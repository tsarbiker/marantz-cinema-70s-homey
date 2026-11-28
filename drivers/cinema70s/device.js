'use strict';

const http = require('http');
const https = require('https');
const Homey = require('homey');
const { MarantzConnection } = require('../../lib/MarantzConnection');
const { discoveryMethods } = require('../../lib/pairing');
const { HeosConnection } = require('../../lib/HeosConnection');
const { INPUTS, normalizeInput } = require('../../lib/inputs');

const DB_OFFSET = 80; // absolute 80 = 0 dB on the receiver display
const MIN_DB = -80;
const onOff = (v) => (v ? 'ON' : 'OFF');
const TIDAL_SID = 10; // HEOS music source id for TIDAL
const HEOS_INPUTS = new Set(['NET']); // inputs whose playback HEOS knows about
const RECEIVER_ART = '/assets/receiver_art.png'; // cover shown for TV, Blu-ray, … inputs
const SD_LABELS = {
  EARC: 'eARC', ARC: 'ARC', HDMI: 'HDMI', DIGITAL: 'Digital', ANALOG: 'Analog', AUTO: null, NO: null,
};

/** Settings that map 1:1 to a capability: command to send, and how to read the receiver's reply. */
const SETTINGS = {
  sound_mode: { cmd: (v) => `MS${v}` },
  dynamic_eq: { cmd: (v) => `PSDYNEQ ${onOff(v)}`, re: /^PSDYNEQ (ON|OFF)$/, parse: (m) => m[1] === 'ON' },
  dynamic_volume: { cmd: (v) => `PSDYNVOL ${v}`, re: /^PSDYNVOL (\w+)$/, parse: (m) => m[1] },
  multeq: { cmd: (v) => `PSMULTEQ:${v}`, re: /^PSMULTEQ:\s*(\S+)$/, parse: (m) => m[1] },
  cinema_eq: { cmd: (v) => `PSCINEMA EQ.${onOff(v)}`, re: /^PSCINEMA EQ\.(ON|OFF)$/, parse: (m) => m[1] === 'ON' },
  loudness_management: { cmd: (v) => `PSLOM ${onOff(v)}`, re: /^PSLOM (ON|OFF)$/, parse: (m) => m[1] === 'ON' },
  tone_control: { cmd: (v) => `PSTONE CTRL ${onOff(v)}`, re: /^PSTONE CTRL (ON|OFF)$/, parse: (m) => m[1] === 'ON' },
  bass: { cmd: (v) => `PSBAS ${50 + Math.round(v)}`, re: /^PSBAS (\d{2})$/, parse: (m) => Number(m[1]) - 50 },
  treble: { cmd: (v) => `PSTRE ${50 + Math.round(v)}`, re: /^PSTRE (\d{2})$/, parse: (m) => Number(m[1]) - 50 },
  drc: { cmd: (v) => `PSDRC ${v}`, re: /^PSDRC (\w+)$/, parse: (m) => m[1] },
  audio_delay: {
    cmd: (v) => `PSDELAY ${String(Math.round(v)).padStart(3, '0')}`, re: /^PSDELAY (\d{3})$/, parse: (m) => Number(m[1]),
  },
  sleep_timer: { cmd: (v) => (v === 'OFF' ? 'SLPOFF' : `SLP${v}`), re: /^SLP(OFF|\d{3})$/, parse: (m) => m[1] },
  dimmer: { cmd: (v) => `DIM ${v}`, re: /^DIM (BRI|DIM|DAR|OFF)$/, parse: (m) => m[1] },
  eco_mode: { cmd: (v) => `ECO${v}`, re: /^ECO(ON|AUTO|OFF)$/, parse: (m) => m[1] },
  auto_standby: { cmd: (v) => `STBY${v}`, re: /^STBY(OFF|\d+M)$/, parse: (m) => m[1] },
  hdmi_audio_out: { cmd: (v) => `VSAUDIO ${v}`, re: /^VSAUDIO (AMP|TV)$/, parse: (m) => m[1] },
};

const QUERIES = [
  'ZM?', 'MV?', 'MU?', 'SI?', 'MS?', 'PSDYNEQ ?', 'PSDYNVOL ?', 'PSMULTEQ: ?', 'PSCINEMA EQ. ?', 'PSLOM ?',
  'PSTONE CTRL ?', 'PSBAS ?', 'PSTRE ?', 'PSDRC ?', 'PSDELAY ?', 'SLP?', 'DIM ?', 'ECO?', 'STBY?',
  'VSAUDIO ?', 'TMAN?', 'SSFUN ?', 'SSSOD ?', 'SSINFAISFSV ?', 'SD?',
];

const REPEAT_TO_HOMEY = { off: 'none', on_one: 'track', on_all: 'playlist' };
const REPEAT_TO_HEOS = { none: 'off', track: 'on_one', playlist: 'on_all' };

class Cinema70sDevice extends Homey.Device {

  async onInit() {
    this._volume = null; // absolute 0..98
    this._input = this.getCapabilityValue('input_source');
    this._surround = this.getCapabilityValue('surround_mode');
    this._inputNames = new Map(INPUTS);
    this._inputsInUse = null;
    this._ssfun = null;
    this._sssod = null;
    this._tuner = {};
    this._heosMedia = {};
    this._signal = {};

    await this._migrate();

    this._triggers = {
      input: this.homey.flow.getDeviceTriggerCard('input_changed'),
      surround: this.homey.flow.getDeviceTriggerCard('surround_mode_changed'),
      nowPlaying: this.homey.flow.getDeviceTriggerCard('now_playing_changed'),
    };

    this.registerCapabilityListener('onoff', (on) => this.sendCommand(on ? 'ZMON' : 'ZMOFF'));
    this.registerCapabilityListener('volume_set', (level) => this.setVolumeDb(MIN_DB + level * (this._maxDb() - MIN_DB)));
    this.registerCapabilityListener('volume_up', () => this._stepVolume(+1));
    this.registerCapabilityListener('volume_down', () => this._stepVolume(-1));
    this.registerCapabilityListener('volume_mute', (mute) => this.sendCommand(mute ? 'MUON' : 'MUOFF'));
    this.registerCapabilityListener('input_source', (code) => this.setInput(code));
    for (const [cap, def] of Object.entries(SETTINGS)) {
      this.registerCapabilityListener(cap, (value) => this.sendCommand(def.cmd(value)));
    }

    this.registerCapabilityListener('speaker_playing', (play) => this._mediaPlay(play));
    this.registerCapabilityListener('speaker_next', () => this._mediaSkip('player/play_next'));
    this.registerCapabilityListener('speaker_prev', () => this._mediaSkip('player/play_previous'));
    this.registerCapabilityListener('speaker_shuffle', (on) => this.heosPlayer('player/set_play_mode', { shuffle: on ? 'on' : 'off' }));
    this.registerCapabilityListener('speaker_repeat', (mode) => this.heosPlayer('player/set_play_mode', { repeat: REPEAT_TO_HEOS[mode] || 'off' }));

    await this._initAlbumArt();
    this._connect(this.getSetting('ip'));
  }

  /** Keep devices paired with an older version in line with the driver manifest. */
  async _migrate() {
    const { capabilities, class: cls } = this.driver.manifest;
    for (const cap of capabilities) {
      if (!this.hasCapability(cap)) await this.addCapability(cap).catch(this.error);
    }
    for (const cap of this.getCapabilities()) {
      if (!capabilities.includes(cap)) await this.removeCapability(cap).catch(this.error);
    }
    if (this.getClass() !== cls) await this.setClass(cls).catch(this.error);
  }

  // ---------------------------------------------------------------- connections

  _connect(host) {
    this.conn?.close();
    this.heos?.close();

    const conn = new MarantzConnection({ host, queries: QUERIES, log: (...a) => this.log(...a) });
    this.conn = conn;
    this.setUnavailable(this.homey.__('device.offline')).catch(this.error);
    conn.on('online', () => this.setAvailable().catch(this.error));
    conn.on('offline', () => this.setUnavailable(this.homey.__('device.offline')).catch(this.error));
    conn.on('line', (line) => {
      try {
        this._handleLine(line);
      } catch (err) {
        this.error(`Failed to handle "${line}":`, err);
      }
    });

    const heos = new HeosConnection({ host, log: (...a) => this.log(...a) });
    this.heos = heos;
    heos.on('online', () => this._refreshMedia());
    heos.on('event', (name, params) => this._handleHeosEvent(name, params));
  }

  async sendCommand(cmd) {
    if (!cmd) return;
    if (!this.conn || !this.conn.online) throw new Error(this.homey.__('device.offline'));
    await this.conn.send(cmd);
  }

  async heosPlayer(command, params) {
    if (!this.heos || !this.heos.online) throw new Error(this.homey.__('device.heos_offline'));
    return this.heos.player(command, params);
  }

  // ---------------------------------------------------------------- telnet feedback

  _handleLine(line) {
    let m;
    if (line === 'ZMON' || line === 'ZMOFF' || line === 'PWSTANDBY') {
      this._set('onoff', line === 'ZMON');
      return this.homey.setTimeout(() => this._renderMedia(), 0);
    }
    if (line.startsWith('MVMAX')) return undefined;
    if ((m = /^MV(\d{2,3})$/.exec(line))) return this._onVolume(MarantzConnection.wireToVolume(m[1]));
    if (line === 'MUON' || line === 'MUOFF') {
      this._set('volume_mute', line === 'MUON');
      return this.homey.setTimeout(() => this._renderMedia(), 0);
    }
    if ((m = /^SI(.+)$/.exec(line))) return this._onInput(normalizeInput(m[1]));
    if ((m = /^MS(.+)$/.exec(line))) return /^MS(SMART|QUICK)/.test(line) ? undefined : this._onSurround(m[1].trim());
    if ((m = /^SYSDA\s*(.*)$/.exec(line))) {
      this._signal.da = m[1].trim();
      this._set('audio_signal', this._signal.da || '-');
      return this._renderMedia();
    }
    if ((m = /^SYSMI\s*(.*)$/.exec(line))) return this._setSignal('mi', m[1].trim());
    if ((m = /^SSINFAISFSV\s*(.*)$/.exec(line))) return this._setSignal('fs', m[1].trim());
    if ((m = /^SD(EARC|ARC|HDMI|DIGITAL|ANALOG|AUTO|NO)$/.exec(line))) return this._setSignal('sd', m[1]);
    if ((m = /^SSFUN(.*)$/.exec(line))) return this._onInputName(m[1]);
    if ((m = /^SSSOD(.*)$/.exec(line))) return this._onInputUse(m[1]);
    if ((m = /^TMAN(FM|AM)$/.exec(line))) return this._onTuner({ band: m[1] });
    if ((m = /^TFAN(\d{6})$/.exec(line))) return this._onTuner({ freq: m[1] });
    if ((m = /^TPAN(\d{2}|OFF)$/.exec(line))) return this._onTuner({ preset: m[1] });

    for (const [cap, def] of Object.entries(SETTINGS)) {
      if (def.re && (m = def.re.exec(line))) return this._set(cap, def.parse(m));
    }
    return undefined;
  }

  _setSignal(key, value) {
    if (this._signal[key] === value) return;
    this._signal[key] = value;
    this._renderMedia();
  }

  _set(cap, value) {
    if (!this.hasCapability(cap)) return;
    if (this.getCapabilityValue(cap) === value) return;
    this.setCapabilityValue(cap, value)
      .then(() => this._pushWidget())
      .catch(this.error);
  }

  // ---------------------------------------------------------------- dashboard widget

  /** Everything the "Now playing" widget shows. */
  getWidgetState() {
    const heos = this._isHeosInput();
    const cap = (id) => this.getCapabilityValue(id);
    let art = null;
    if (!heos) art = 'receiver';
    else if (this._heosMedia && this._heosMedia.art && !/^https?:\/\/(10\.|127\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(this._heosMedia.art)) {
      art = this._heosMedia.art.replace(/^http:/, 'https:');
    }
    return {
      id: this.getData().id,
      name: this.getName(),
      available: this.getAvailable(),
      on: cap('onoff') === true,
      muted: cap('volume_mute') === true,
      volume: cap('volume_set'),
      volumeDb: cap('volume_db'),
      playing: cap('speaker_playing') === true,
      heos,
      track: cap('speaker_track') || '',
      artist: cap('speaker_artist') || '',
      album: cap('speaker_album') || '',
      art,
      input: this._input || null,
      inputs: this.inputList(),
    };
  }

  /** Push the state to open widgets (debounced: several capabilities often change together). */
  _pushWidget() {
    this.homey.clearTimeout(this._widgetTimer);
    this._widgetTimer = this.homey.setTimeout(() => {
      this.homey.api.realtime('state', this.getWidgetState());
    }, 150);
  }

  /** Commands from the widget go through the normal capability listeners. */
  async widgetCommand(action, value) {
    const run = (capId, v) => this.triggerCapabilityListener(capId, v);
    switch (action) {
      case 'power': return run('onoff', Boolean(value));
      case 'volume': return run('volume_set', Math.max(0, Math.min(1, Number(value))));
      case 'volume_up': return run('volume_up', true);
      case 'volume_down': return run('volume_down', true);
      case 'mute': return run('volume_mute', Boolean(value));
      case 'play': return run('speaker_playing', true);
      case 'pause': return run('speaker_playing', false);
      case 'next': return run('speaker_next', true);
      case 'prev': return run('speaker_prev', true);
      case 'input': return run('input_source', String(value));
      default: throw new Error(`Unknown action ${action}`);
    }
  }

  _maxDb() {
    const v = Number(this.getSetting('max_volume_db'));
    return Number.isFinite(v) ? Math.max(MIN_DB + 1, Math.min(18, v)) : 0;
  }

  _onVolume(abs) {
    if (abs === null) return;
    this._volume = abs;
    const db = abs - DB_OFFSET;
    this._set('volume_db', db);
    const level = (db - MIN_DB) / (this._maxDb() - MIN_DB);
    this._set('volume_set', Math.round(Math.max(0, Math.min(1, level)) * 100) / 100);
  }

  _onInput(code) {
    if (!this._inputNames.has(code)) {
      this.log(`Unknown input code ${code}`);
      return;
    }
    this._set('input_source', code);
    if (code !== this._input) {
      this._input = code;
      this._triggers.input.trigger(this, { input: this.inputName(code) }).catch(this.error);
      this._scheduleSignalQuery();
    }
    this._renderMedia();
  }

  _onSurround(mode) {
    this._set('surround_mode', mode);
    const picker = this.homey.manifest.capabilities.sound_mode.values.find((v) => v.id === mode);
    if (picker) this._set('sound_mode', picker.id);
    if (mode !== this._surround) {
      this._surround = mode;
      this._triggers.surround.trigger(this, { mode }).catch(this.error);
      this._scheduleSignalQuery();
    }
  }

  /** "SSFUNBD Blu-ray     " lines: the names given to the inputs on the receiver, ending in "SSFUN END". */
  _onInputName(rest) {
    if (rest.trim() === 'END') {
      if (this._ssfun) {
        for (const [code, name] of this._ssfun) this._inputNames.set(code, name);
        this._ssfun = null;
        this._applyInputNames();
      }
      return;
    }
    const m = /^(\S+)\s+(.+)$/.exec(rest);
    if (!m) return;
    if (!this._ssfun) this._ssfun = new Map();
    this._ssfun.set(normalizeInput(m[1]), m[2].trim());
  }

  /** "SSSODBD USE" / "SSSODCD DEL" lines: which inputs are enabled, ending in "SSSOD END". */
  _onInputUse(rest) {
    if (rest.trim() === 'END') {
      if (this._sssod) {
        this._inputsInUse = this._sssod;
        this._sssod = null;
        this._applyInputNames();
      }
      return;
    }
    const m = /^(\S+)\s+(USE|DEL)$/.exec(rest.trim());
    if (!m) return;
    if (!this._sssod) this._sssod = new Set(['NET', 'BT']); // never listed but always available
    if (m[2] === 'USE') this._sssod.add(normalizeInput(m[1]));
  }

  inputName(code) {
    return this._inputNames.get(code) || code;
  }

  /** Inputs to offer in pickers and Flow cards: the enabled ones with their names on the receiver. */
  inputList() {
    return INPUTS
      .map(([code]) => code)
      .filter((code) => !this._inputsInUse || this._inputsInUse.has(code) || code === this._input)
      .map((code) => ({ id: code, name: this.inputName(code) }));
  }

  _applyInputNames() {
    const values = this.inputList().map(({ id, name }) => ({ id, title: { en: name } }));
    const key = JSON.stringify(values);
    if (key === this._appliedInputs) return;
    this._appliedInputs = key;
    this._renderMedia();
    this.setCapabilityOptions('input_source', { values })
      .catch((err) => this.log('Could not rename inputs in the picker:', err.message));
  }

  _onTuner(part) {
    Object.assign(this._tuner, part);
    const { band = 'FM', freq, preset } = this._tuner;
    if (!freq) return;
    const n = Number(freq);
    const f = band === 'AM' ? `${n} kHz` : `${(n / 100).toFixed(2)} MHz`;
    const p = preset && preset !== 'OFF' ? ` · P${preset}` : '';
    this._set('tuner_station', `${band} ${f}${p}`);
  }

  // ---------------------------------------------------------------- media (first tab)
  //
  // HEOS only knows about streamed music (input "HEOS Music": TIDAL, AirPlay, Spotify…). On the other
  // inputs it is idle and still reports the last song, so there the tab shows the input, the incoming
  // audio format and the sound mode instead, and play/pause mutes the receiver.

  _isHeosInput() {
    return !this._input || HEOS_INPUTS.has(this._input);
  }

  _handleHeosEvent(name, params) {
    if (params.pid !== undefined && String(params.pid) !== String(this.heos.pid)) return;
    if (name === 'player_state_changed') {
      this._heosMedia.playing = params.state === 'play';
      this._renderMedia();
    } else if (name === 'player_now_playing_changed') {
      this._refreshNowPlaying().catch(this.error);
    } else if (name === 'repeat_mode_changed') {
      this._set('speaker_repeat', REPEAT_TO_HOMEY[params.repeat] || 'none');
    } else if (name === 'shuffle_mode_changed') {
      this._set('speaker_shuffle', params.shuffle === 'on');
    }
  }

  async _refreshMedia() {
    try {
      const state = await this.heos.player('player/get_play_state');
      this._heosMedia.playing = state.params.state === 'play';
      const mode = await this.heos.player('player/get_play_mode');
      this._set('speaker_repeat', REPEAT_TO_HOMEY[mode.params.repeat] || 'none');
      this._set('speaker_shuffle', mode.params.shuffle === 'on');
      await this._refreshNowPlaying();
    } catch (err) {
      this.log('HEOS refresh failed:', err.message);
    }
  }

  async _refreshNowPlaying() {
    const { payload = {} } = await this.heos.player('player/get_now_playing_media');
    Object.assign(this._heosMedia, {
      track: payload.song || payload.station || '',
      artist: payload.artist || '',
      album: payload.album || '',
      art: payload.image_url || null,
    });
    this._renderMedia();
    const { track, artist, album } = this._heosMedia;
    const key = `${track}|${artist}|${album}`;
    if (track && this._isHeosInput() && key !== this._nowPlayingKey) {
      this._nowPlayingKey = key;
      this._triggers.nowPlaying.trigger(this, { track, artist, album }).catch(this.error);
    }
  }

  /** Incoming audio for non-HEOS inputs, e.g. "PCM · 48 kHz · eARC". */
  _signalText() {
    const { da, fs, sd } = this._signal;
    const rate = fs && /^[\d.]+K$/i.test(fs) ? `${fs.slice(0, -1)} kHz` : null;
    return [da, rate, SD_LABELS[sd] || null].filter(Boolean).join(' · ');
  }

  _renderMedia() {
    if (!this._heosMedia) return;
    if (this._isHeosInput()) {
      const m = this._heosMedia;
      this._set('speaker_playing', m.playing === true);
      this._set('speaker_track', m.track || '');
      this._set('speaker_artist', m.artist || '');
      this._set('speaker_album', m.album || '');
      this._showArt(m.art);
    } else {
      const on = this.getCapabilityValue('onoff') === true;
      this._set('speaker_playing', on && this.getCapabilityValue('volume_mute') !== true);
      this._set('speaker_track', this.inputName(this._input));
      this._set('speaker_artist', on ? this._signalText() : '');
      this._set('speaker_album', on ? (this._signal.mi || this._surround || '') : '');
      this._showArt(RECEIVER_ART);
    }
  }

  _scheduleSignalQuery() {
    this.homey.clearTimeout(this._signalTimer);
    this._signalTimer = this.homey.setTimeout(() => {
      for (const q of ['SSINFAISFSV ?', 'SD?']) this.conn?.send(q).catch(() => {});
    }, 2000);
  }

  async _mediaPlay(play) {
    if (this._isHeosInput()) {
      await this.heosPlayer('player/set_play_state', { state: play ? 'play' : 'pause' });
      return;
    }
    if (play && this.getCapabilityValue('onoff') !== true) await this.sendCommand('ZMON');
    await this.sendCommand(play ? 'MUOFF' : 'MUON');
  }

  async _mediaSkip(command) {
    if (!this._isHeosInput()) throw new Error(this.homey.__('device.heos_only', { input: this.inputName(this._input) }));
    await this.heosPlayer(command);
  }

  async _initAlbumArt() {
    try {
      this._art = await this.homey.images.createImage();
      await this.setAlbumArtImage(this._art);
    } catch (err) {
      this.error('Album art setup failed:', err);
    }
  }

  /**
   * Point the album art at a new cover. Internet covers (TIDAL, TuneIn…) are handed to Homey as an
   * https URL, which Homey fetches and caches itself; covers on the local network (a HEOS music server)
   * have no https, so the app streams those.
   */
  _showArt(url) {
    const key = url || null;
    if (key === this._artKey) return;
    this._artKey = key;
    this._updateAlbumArt(key).catch((err) => this.log('Album art update failed:', err.message));
  }

  async _updateAlbumArt(url) {
    if (!this._art) return;
    if (url === RECEIVER_ART) {
      this._art.setPath(RECEIVER_ART);
      await this._art.update();
      return;
    }
    const local = !url || /^https?:\/\/(10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(url);
    if (!url) {
      try {
        this._art.setUrl(null);
      } catch (err) {
        return; // keep the last cover rather than fail
      }
    } else if (!local) {
      this._art.setUrl(url.replace(/^http:/, 'https:'));
    } else {
      this._art.setStream(async (stream) => {
        const res = await new Promise((resolve, reject) => {
          const lib = url.startsWith('https:') ? https : http;
          const req = lib.get(url, { timeout: 10000 }, resolve);
          req.on('timeout', () => req.destroy(new Error('timeout')));
          req.on('error', reject);
        });
        if (res.statusCode !== 200) {
          res.resume();
          const err = new Error(`HTTP ${res.statusCode} for ${url}`);
          this.log('Album art stream failed:', err.message);
          throw err;
        }
        res.pipe(stream);
      });
    }
    await this._art.update();
  }

  async heosFavourites() {
    if (!this.heos || !this.heos.online) throw new Error(this.homey.__('device.heos_offline'));
    const { payload = [] } = await this.heos.request('browse/browse', { sid: 1028 });
    return payload.map((f, i) => ({ id: String(i + 1), name: f.name, description: f.type || '' }));
  }

  async playFavourite(preset) {
    await this.heosPlayer('player/set_play_state', { state: 'stop' }).catch(() => {});
    await this.heosPlayer('browse/play_preset', { preset });
  }

  /** The user's TIDAL playlists (own and favourited) as seen by HEOS, cached for a minute. */
  async tidalPlaylists() {
    if (this._tidalCache && Date.now() - this._tidalCache.at < 60 * 1000) return this._tidalCache.items;
    if (!this.heos || !this.heos.online) throw new Error(this.homey.__('device.heos_offline'));
    const sources = await this.heos.request('browse/get_music_sources');
    const tidal = (sources.payload || []).find((s) => Number(s.sid) === TIDAL_SID);
    if (!tidal || tidal.available !== 'true') throw new Error(this.homey.__('device.tidal_not_linked'));

    const items = [];
    const seen = new Set();
    for (const [cid, label] of [['My Music-Playlists-Created by me', 'created'], ['My Music-Playlists-Favorited', 'favorited']]) {
      const { payload = [] } = await this.heos.request('browse/browse', { sid: TIDAL_SID, cid, range: '0,199' });
      for (const p of payload) {
        if (!p.cid || seen.has(p.cid)) continue;
        seen.add(p.cid);
        items.push({
          id: p.cid,
          name: p.name,
          description: this.homey.__(`tidal.${label}`),
          image: p.image_url ? p.image_url.replace(/^http:/, 'https:') : undefined,
        });
      }
    }
    this._tidalCache = { at: Date.now(), items };
    return items;
  }

  /** mode: HEOS add_to_queue aid (1 play now, 2 play next, 3 add to end, 4 replace queue and play). */
  async playTidalPlaylist(cid, mode = '4', shuffle = 'keep') {
    await this.heosPlayer('browse/add_to_queue', {
      sid: TIDAL_SID, cid, aid: mode,
    });
    if (shuffle !== 'keep') await this.heosPlayer('player/set_play_mode', { shuffle });
  }

  async playUrl(url) {
    await this.heosPlayer('browse/play_stream', { url });
  }

  // ---------------------------------------------------------------- actions

  async _stepVolume(direction) {
    if (this._volume === null) {
      await this.sendCommand(direction > 0 ? 'MVUP' : 'MVDOWN');
      return;
    }
    const step = Number(this.getSetting('volume_step_db')) || 1;
    await this.setVolumeDb(this._volume - DB_OFFSET + direction * step);
  }

  async setVolumeDb(db) {
    if (!Number.isFinite(db)) throw new Error(this.homey.__('control.invalid_volume'));
    const clamped = Math.max(MIN_DB, Math.min(this._maxDb(), db));
    await this.sendCommand(`MV${MarantzConnection.volumeToWire(clamped + DB_OFFSET)}`);
  }

  async setInput(code) {
    await this.sendCommand(`SI${code}`);
  }

  async setSetting(cap, value) {
    await this.sendCommand(SETTINGS[cap].cmd(value));
  }

  async setChannelLevel(channel, db) {
    const v = Math.max(-12, Math.min(12, db));
    await this.sendCommand(`CV${channel} ${MarantzConnection.volumeToWire(50 + v)}`);
  }

  async tunerPreset(preset) {
    await this.sendCommand(`TPAN${String(Math.round(preset)).padStart(2, '0')}`);
  }

  async tunerFrequency(mhz) {
    const n = Math.round(mhz * 20) * 5; // FM in 0.05 MHz steps, sent as 1/100 MHz
    await this.sendCommand(`TFAN${String(n).padStart(6, '0')}`);
  }

  // ---------------------------------------------------------------- lifecycle

  async onSettings({ newSettings, changedKeys }) {
    if (changedKeys.includes('ip')) {
      const ip = String(newSettings.ip || '').trim();
      if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) throw new Error(this.homey.__('pair.invalid_ip'));
      this.homey.setTimeout(() => this._connect(ip), 0);
    }
    if (changedKeys.includes('max_volume_db') && this._volume !== null) {
      this.homey.setTimeout(() => this._onVolume(this._volume), 0);
    }
  }

  async onUninit() {
    this.conn?.close();
    this.heos?.close();
  }

  async onDeleted() {
    this.conn?.close();
    this.heos?.close();
  }

}

Cinema70sDevice.SETTINGS = SETTINGS;
Object.assign(Cinema70sDevice.prototype, discoveryMethods);
module.exports = Cinema70sDevice;
