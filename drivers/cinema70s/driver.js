'use strict';

const Homey = require('homey');
const { registerPairing } = require('../../lib/pairing');

const SETTING_ACTIONS = [
  'sound_mode', 'dynamic_eq', 'dynamic_volume', 'multeq', 'cinema_eq', 'loudness_management', 'tone_control',
  'bass', 'treble', 'drc', 'audio_delay', 'sleep_timer', 'dimmer', 'eco_mode', 'auto_standby', 'hdmi_audio_out',
];

const filterByQuery = (items, query) => {
  const q = String(query || '').toLowerCase();
  return items.filter((i) => i.name.toLowerCase().includes(q));
};

class Cinema70sDriver extends Homey.Driver {

  async onInit() {
    const inputArg = (card) => card.registerArgumentAutocompleteListener(
      'input', async (query, { device }) => filterByQuery(device.inputList(), query),
    );
    const cond = this.homey.flow.getConditionCard('input_is');
    inputArg(cond);
    cond.registerRunListener(async ({ device, input }) => device.getCapabilityValue('input_source') === input.id);

    const action = (id, fn) => this.homey.flow.getActionCard(id).registerRunListener(fn);
    inputArg(action('set_input', ({ device, input }) => device.setInput(input.id)));
    action('set_volume_db', ({ device, volume }) => device.setVolumeDb(volume));
    action('smart_select', ({ device, slot }) => device.sendCommand(`MSSMART${slot}`));
    action('set_channel_level', ({ device, channel, level }) => device.setChannelLevel(channel, level));
    action('tuner_preset', ({ device, preset }) => device.tunerPreset(preset));
    action('tuner_frequency', ({ device, frequency }) => device.tunerFrequency(frequency));
    action('play_tidal_playlist', ({
      device, playlist, mode, shuffle,
    }) => device.playTidalPlaylist(playlist.id, mode, shuffle))
      .registerArgumentAutocompleteListener('playlist', async (query, { device }) => filterByQuery(await device.tidalPlaylists(), query));
    action('play_url', ({ device, url }) => device.playUrl(url.trim()));
    action('send_command', ({ device, command }) => device.sendCommand(command.trim()));
    action('play_favourite', ({ device, favourite }) => device.playFavourite(favourite.id))
      .registerArgumentAutocompleteListener('favourite', async (query, { device }) => filterByQuery(await device.heosFavourites(), query));

    for (const cap of SETTING_ACTIONS) {
      action(`set_${cap}`, ({ device, value }) => {
        let v = value;
        if (v === 'on' || v === 'off') v = v === 'on';
        return device.setSetting(cap, v);
      });
    }
  }

  async onPair(session) {
    registerPairing(this, session, ({
      host, id, did, name,
    }) => ({
      name,
      data: { id },
      store: { did },
      settings: { ip: host },
    }));
  }

}

module.exports = Cinema70sDriver;
