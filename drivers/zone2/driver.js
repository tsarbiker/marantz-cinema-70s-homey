'use strict';

const Homey = require('homey');
const { registerPairing } = require('../../lib/pairing');

class Zone2Driver extends Homey.Driver {

  async onInit() {
    const action = (id, fn) => this.homey.flow.getActionCard(id).registerRunListener(fn);
    action('zone2_set_input', ({ device, input }) => device.setInput(input));
    action('zone2_set_volume_db', ({ device, volume }) => device.setVolumeDb(volume));
  }

  async onPair(session) {
    registerPairing(this, session, ({
      host, id, did, name,
    }) => ({
      name: `${name} zone 2`,
      data: { id: `${id}-zone2` },
      store: { did },
      settings: { ip: host },
    }));
  }

}

module.exports = Zone2Driver;
