'use strict';

const net = require('net');
const { MarantzConnection } = require('./MarantzConnection');
const { HeosConnection } = require('./HeosConnection');

const SUPPORTED_MODEL = /cinema\s*70s/i; // announced model, e.g. "Marantz CINEMA 70s"

const txt = (result, key) => (result && result.txt && (result.txt[key] || result.txt[key.toUpperCase()])) || null;

/** HEOS players announced on the network (mDNS _heos-audio._tcp); `all` includes other models. */
function discovered(driver, { all = false } = {}) {
  const results = Object.values(driver.getDiscoveryStrategy().getDiscoveryResults());
  return results
    .filter((r) => r.address && net.isIP(r.address) === 4)
    .map((r) => ({
      ip: r.address,
      did: txt(r, 'did') || r.id,
      name: r.name || txt(r, 'model') || r.address,
      model: txt(r, 'model') || '',
    }))
    .filter((r) => all || SUPPORTED_MODEL.test(r.model) || SUPPORTED_MODEL.test(r.name));
}

/** Check that a receiver answers at `ip` and return what we need to create a device. */
async function identify(driver, ip) {
  const host = String(ip || '').trim();
  if (net.isIP(host) !== 4) throw new Error(driver.homey.__('pair.invalid_ip'));
  try {
    await MarantzConnection.probe(host);
  } catch (err) {
    throw new Error(driver.homey.__('pair.connect_failed', { ip: host, message: err.message }));
  }
  const found = discovered(driver, { all: true }).find((r) => r.ip === host);
  const heos = await HeosConnection.findPlayer(host);
  const mac = found ? null : await driver.homey.arp.getMac(host).catch(() => null);
  return {
    host,
    did: found ? found.did : null,
    id: (found && found.did) || (heos && heos.serial) || mac || host,
    name: (heos && heos.name) || (found && found.name) || 'Marantz Cinema 70s',
  };
}

/** Wire the shared "find_receiver" pair view to a driver; `toDevice(info)` builds the device object. */
function registerPairing(driver, session, toDevice) {
  session.setHandler('discover', async () => {
    const raw = Object.values(driver.getDiscoveryStrategy().getDiscoveryResults());
    const list = discovered(driver);
    if (list.length === 0) {
      driver.log(`Pairing: ${raw.length} HEOS device(s) on the network, none listed:`,
        JSON.stringify(raw.map((r) => ({ id: r.id, address: r.address, name: r.name, txt: r.txt }))));
    }
    return list;
  });
  session.setHandler('view_error', async (message) => driver.error('Pair view error:', message));
  session.setHandler('connect', async ({ ip }) => {
    driver.log(`Pairing: connecting to ${ip}`);
    try {
      const device = toDevice(await identify(driver, ip));
      const existing = driver.getDevices().find((d) => d.getData().id === device.data.id);
      driver.log(`Pairing: found ${device.name} (${device.data.id})${existing ? ', already added' : ''}`);
      if (existing) throw new Error(driver.homey.__('pair.already_added', { name: existing.getName() }));
      return device;
    } catch (err) {
      driver.error('Pairing failed:', err.message);
      throw err;
    }
  });
  session.setHandler('created', async () => driver.log('Pairing: device created'));
}

/**
 * Discovery hooks for Homey.Device classes (mix into the prototype). They recognise "this" receiver in
 * mDNS results by its announced device id and follow it to a new IP address. The device needs _connect(ip).
 */
const discoveryMethods = {
  onDiscoveryResult(result) {
    const did = txt(result, 'did') || result.id;
    const mine = this.getStoreValue('did');
    if (mine) return did === mine;
    if (result.address === this.getSetting('ip')) {
      this.setStoreValue('did', did).catch(this.error); // paired by IP: remember for next time
      return true;
    }
    return false;
  },

  async onDiscoveryAvailable(result) {
    await this._followAddress(result);
  },

  async onDiscoveryAddressChanged(result) {
    await this._followAddress(result);
  },

  async onDiscoveryLastSeenChanged() {},

  async _followAddress(result) {
    if (!result.address || result.address === this.getSetting('ip')) return;
    this.log(`Receiver moved to ${result.address}`);
    await this.setSettings({ ip: result.address }).catch(this.error);
    this._connect(result.address);
  },
};

module.exports = { discovered, identify, registerPairing, discoveryMethods };
