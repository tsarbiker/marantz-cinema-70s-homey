# Marantz Cinema 70s for Homey

Unofficial Homey Pro app (SDK 3) for the Marantz Cinema 70s AV receiver. Everything runs on your local network: no cloud, no account.

## Features

**Main zone** (speaker device)
- Power, volume slider with dB readout, volume up/down, mute
- Play/pause, next/previous, shuffle, repeat, with track, artist, album and album art from HEOS
- Input picker that uses the input names you set on the receiver and only shows the inputs you enabled
- Sound mode, current decoding and incoming audio signal
- Audyssey MultEQ, Dynamic EQ, Dynamic Volume, Cinema EQ, loudness management, dynamic compression
- Tone control with bass and treble, audio delay
- Sleep timer, display brightness, ECO mode, auto standby, HDMI audio out
- Tuner station readout

**Zone 2** (separate speaker device, optional)
- Power, volume, mute, input (including "same as main zone"), sleep timer

**Flows**
- Triggers: input changed, decoding changed, now playing changed
- Condition: input is …
- Actions: switch input, set volume in dB, every sound and system setting above, speaker level per channel, Smart Select 1–4, tune to preset or FM frequency, play TIDAL playlist, play HEOS favourite, play a URL, send a raw control command

## How it talks to the receiver

| Port | Protocol | Used for |
|---|---|---|
| 23 | Marantz/Denon control protocol (telnet) | power, volume, inputs, sound settings, tuner, zone 2 |
| 1255 | HEOS CLI (JSON lines) | playback, now playing, TIDAL playlists, favourites |
| mDNS `_heos-audio._tcp` | Homey discovery | finding the receiver and following IP changes |

The Cinema 70s accepts several control connections at once, so this app can run alongside the HEOS app or other integrations.

## Receiver setup

- **Setup > Network > Network Control: Always On**, or Homey cannot switch the receiver on from standby.
- Homey finds the receiver on the network and follows it when its IP address changes. If it is not found, you can enter the IP address while pairing.
- For **Play TIDAL playlist**, sign in to TIDAL in the HEOS app. The playlists come from that account.

## Development

```bash
homey app validate --level publish
homey app run --remote           # run on your Homey Pro
python3 -I scripts/make_images.py FRONT.png LIFESTYLE.jpg   # rebuild images from the Marantz studio photos
```

Edit `.homeycompose/` and `drivers/*/driver*.compose.json`; `app.json` is generated.

## License

MIT
