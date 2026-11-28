'use strict';

function findDevice(homey, id) {
  const device = homey.drivers.getDriver('cinema70s').getDevices().find((d) => d.getData().id === id);
  if (!device) throw new Error('Receiver not found. Choose it again in the widget settings.');
  return device;
}

module.exports = {
  async getState({ homey, query }) {
    return findDevice(homey, query.device).getWidgetState();
  },

  async command({ homey, body }) {
    const device = findDevice(homey, body.device);
    await device.widgetCommand(body.action, body.value);
    return device.getWidgetState();
  },
};
