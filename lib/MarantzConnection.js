'use strict';

const net = require('net');
const { EventEmitter } = require('events');

const PORT = 23;
const COMMAND_GAP_MS = 120; // the protocol asks for at least 50 ms between commands
const POLL_INTERVAL_MS = 30 * 1000;
const RESPONSE_TIMEOUT_MS = 10 * 1000; // no data at all for this long after a poll = dead link
const RECONNECT_MIN_MS = 2000;
const RECONNECT_MAX_MS = 60 * 1000;

/** Absolute volume 0..98 (0.5 steps) <-> the "MV" wire format: "MV50", "MV505", "MV05", "MV055". */
function volumeToWire(abs) {
  const v = Math.round(Math.max(0, Math.min(98, abs)) * 2) / 2;
  const whole = String(Math.floor(v)).padStart(2, '0');
  return v % 1 ? `${whole}5` : whole;
}

function wireToVolume(str) {
  if (!/^\d{2,3}$/.test(str)) return null;
  let v = Number(str.slice(0, 2));
  if (str.length === 3) v += 0.5;
  return v === 99 ? 0 : v; // "99" means "---" (minimum) on Marantz/Denon
}

/**
 * One telnet control connection to a Marantz / Denon AVR (port 23, lines ending in CR).
 * The Cinema 70s accepts several control clients at once, so each Homey device has its own.
 *
 * Events: 'online', 'offline', 'line' (one response line, without CR).
 */
class MarantzConnection extends EventEmitter {

  constructor({ host, queries = [], log }) {
    super();
    this.host = host;
    this.queries = queries; // sent after every (re)connect and by refresh()
    this.log = log || (() => {});
    this.online = false;
    this._queue = [];
    this._buffer = '';
    this._closed = false;
    this._reconnectDelay = RECONNECT_MIN_MS;
    this._connect();
  }

  static volumeToWire(abs) { return volumeToWire(abs); }

  static wireToVolume(str) { return wireToVolume(str); }

  /** Open a short connection, ask for power state and resolve when the receiver answers. */
  static probe(host, timeoutMs = 5000) {
    return new Promise((resolve, reject) => {
      const socket = net.createConnection({ host, port: PORT });
      let buf = '';
      const done = (err, res) => {
        clearTimeout(timer);
        socket.destroy();
        if (err) reject(err); else resolve(res);
      };
      const timer = setTimeout(() => done(new Error('no answer')), timeoutMs);
      socket.setEncoding('utf8');
      socket.on('connect', () => socket.write('PW?\r'));
      socket.on('data', (d) => {
        buf += d;
        if (/PW(ON|STANDBY)/.test(buf)) done(null, { power: buf.includes('PWON') });
      });
      socket.on('error', (err) => done(err));
      socket.on('close', () => done(new Error('connection closed')));
    });
  }

  setHost(host) {
    if (host === this.host) return;
    this.host = host;
    this._socket?.destroy();
  }

  close() {
    this._closed = true;
    clearTimeout(this._reconnectTimer);
    clearTimeout(this._sendTimer);
    clearInterval(this._pollTimer);
    clearTimeout(this._watchdog);
    this._socket?.destroy();
    this.removeAllListeners();
  }

  /** Queue a raw command (without CR). */
  send(cmd) {
    if (!this.online) return Promise.reject(new Error('Receiver is offline'));
    return new Promise((resolve) => {
      this._queue.push({ cmd, resolve });
      this._pump();
    });
  }

  refresh() {
    for (const q of this.queries) this.send(q).catch(() => {});
  }

  _connect() {
    if (this._closed) return;
    const socket = net.createConnection({ host: this.host, port: PORT });
    this._socket = socket;
    socket.setEncoding('utf8');
    socket.setKeepAlive(true, 10000);
    socket.setTimeout(15000);

    socket.on('connect', () => {
      socket.setTimeout(0);
      this.log(`Connected to ${this.host}`);
      this.online = true;
      this._reconnectDelay = RECONNECT_MIN_MS;
      this._buffer = '';
      this.emit('online');
      this.refresh();
      clearInterval(this._pollTimer);
      this._pollTimer = setInterval(() => this._poll(), POLL_INTERVAL_MS);
    });
    socket.on('data', (data) => this._onData(data));
    socket.on('timeout', () => socket.destroy(new Error('connect timeout')));
    socket.on('error', (err) => this.log(`Socket error (${this.host}): ${err.message}`));
    socket.on('close', () => {
      if (this._socket !== socket) return;
      clearInterval(this._pollTimer);
      clearTimeout(this._watchdog);
      clearTimeout(this._sendTimer);
      this._sendTimer = null;
      for (const q of this._queue) q.resolve();
      this._queue = [];
      if (this.online) {
        this.online = false;
        this.emit('offline');
      }
      if (this._closed) return;
      this._reconnectTimer = setTimeout(() => this._connect(), this._reconnectDelay);
      this._reconnectDelay = Math.min(this._reconnectDelay * 2, RECONNECT_MAX_MS);
    });
  }

  _poll() {
    this.send('PW?').catch(() => {});
    clearTimeout(this._watchdog);
    this._watchdog = setTimeout(() => {
      this.log('No answer from receiver, reconnecting');
      this._socket?.destroy();
    }, RESPONSE_TIMEOUT_MS);
  }

  _pump() {
    if (this._sendTimer || !this._queue.length || !this.online) return;
    const { cmd, resolve } = this._queue.shift();
    this._socket.write(`${cmd}\r`);
    resolve();
    this._sendTimer = setTimeout(() => {
      this._sendTimer = null;
      this._pump();
    }, COMMAND_GAP_MS);
  }

  _onData(data) {
    clearTimeout(this._watchdog);
    this._buffer += data;
    const lines = this._buffer.split('\r');
    this._buffer = lines.pop();
    for (const raw of lines) {
      const line = raw.trim();
      if (line) this._handleLine(line);
    }
  }

  _handleLine(line) {
    this.emit('line', line);
  }

}

module.exports = { MarantzConnection };
