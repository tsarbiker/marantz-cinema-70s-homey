'use strict';

const Homey = require('homey');

class MarantzApp extends Homey.App {

  async onInit() {
    this.homey.dashboards.getWidget('now-playing')
      .registerSettingAutocompleteListener('device', async (query) => {
        const q = String(query || '').toLowerCase();
        return this.homey.drivers.getDriver('cinema70s').getDevices()
          .map((d) => ({ name: d.getName(), id: d.getData().id }))
          .filter((d) => d.name.toLowerCase().includes(q));
      });
    this.log('Marantz Cinema 70s app started');
  }

}

module.exports = MarantzApp;
