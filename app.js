'use strict';

const Homey = require('homey');

class MarantzApp extends Homey.App {

  async onInit() {
    this.log('Marantz Cinema 70s app started');
  }

}

module.exports = MarantzApp;
