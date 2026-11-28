'use strict';

const Homey = require('homey');
const { MarantzConnection } = require('../../lib/MarantzConnection');
const { discoveryMethods } = require('../../lib/pairing');
const { normalizeInput } = require('../../lib/inputs');

const DB_OFFSET = 80;
const MIN_DB = -80;

class Zone2Device extends Homey.Device {

  async onInit() {
    this._volume = null;
    this.registerCapabilityListener('onoff', (on) => this.sendCommand(on ? 'Z2ON' : 'Z2OFF'));
    this.registerCapabilityListener('volume_set', (level) => this.setVolumeDb(MIN_DB + level * (this._maxDb() - MIN_DB)));
    this.registerCapabilityListener('volume_up', () => this._step(+1));
    this.registerCapabilityListener('volume_down', () => this._step(-1));
    this.registerCapabilityListener('volume_mute', (mute) => this.sendCommand(mute ? 'Z2MUON' : 'Z2MUOFF'));
    this.registerCapabilityListener('zone_input', (code) => this.setInput(code));
    this.registerCapabilityListener('sleep_timer', (v) => this.sendCommand(v === 'OFF' ? 'Z2SLPOFF' : `Z2SLP${v}`));
    this._connect(this.getSetting('ip'));
  }

  _connect(host) {
    this.conn?.close();
    const conn = new MarantzConnection({ host, queries: ['Z2?', 'Z2MU?', 'Z2SLP?'], log: (...a) => this.log(...a) });
    this.conn = conn;
    this.setUnavailable(this.homey.__('device.offline')).catch(this.error);
    conn.on('online', () => this.setAvailable().catch(this.error));
    conn.on('offline', () => this.setUnavailable(this.homey.__('device.offline')).catch(this.error));
    conn.on('line', (line) => this._handleLine(line));
  }

  _handleLine(line) {
    if (!line.startsWith('Z2')) return;
    const rest = line.slice(2);
    let m;
    if (rest === 'ON' || rest === 'OFF') this._set('onoff', rest === 'ON');
    else if (rest === 'MUON' || rest === 'MUOFF') this._set('volume_mute', rest === 'MUON');
    else if ((m = /^SLP(OFF|\d{3})$/.exec(rest))) this._set('sleep_timer', m[1]);
    else if ((m = /^(\d{2,3})$/.exec(rest))) this._onVolume(MarantzConnection.wireToVolume(m[1]));
    else if (/^(CV|PS|HPF|QUICK|SMART|CS)/.test(rest)) return;
    else {
      const code = normalizeInput(rest);
      const known = this.homey.manifest.capabilities.zone_input.values.some((v) => v.id === code);
      if (known) this._set('zone_input', code);
    }
  }

  _set(cap, value) {
    if (this.getCapabilityValue(cap) !== value) this.setCapabilityValue(cap, value).catch(this.error);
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

  async _step(direction) {
    if (this._volume === null) return this.sendCommand(direction > 0 ? 'Z2UP' : 'Z2DOWN');
    const step = Number(this.getSetting('volume_step_db')) || 1;
    return this.setVolumeDb(this._volume - DB_OFFSET + direction * step);
  }

  async setVolumeDb(db) {
    if (!Number.isFinite(db)) throw new Error(this.homey.__('control.invalid_volume'));
    const abs = Math.round(Math.max(MIN_DB, Math.min(this._maxDb(), db)) + DB_OFFSET);
    await this.sendCommand(`Z2${String(abs).padStart(2, '0')}`);
  }

  async setInput(code) {
    await this.sendCommand(`Z2${code}`);
  }

  async sendCommand(cmd) {
    if (!this.conn || !this.conn.online) throw new Error(this.homey.__('device.offline'));
    await this.conn.send(cmd);
  }

  async onSettings({ newSettings, changedKeys }) {
    if (changedKeys.includes('ip')) {
      const ip = String(newSettings.ip || '').trim();
      if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) throw new Error(this.homey.__('pair.invalid_ip'));
      this.homey.setTimeout(() => this._connect(ip), 0);
    }
  }

  async onUninit() { this.conn?.close(); }

  async onDeleted() { this.conn?.close(); }

}

Object.assign(Zone2Device.prototype, discoveryMethods);
module.exports = Zone2Device;
