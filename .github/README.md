# Airspace in your cups

Take a photo of your coffee cups and each one becomes an airport, with that airport's real air traffic
flying over it as 3D aircraft, in its airline's colours and at its real relative size. Watch it live, or
replay any of the last 14 days at up to 1200x.

[![Three cups seen from above, each an airport: Tokyo Haneda, San Francisco and London Heathrow, with aircraft and their trails flying over each cup](/webspatial-academy/labs/p6-airspace/docs/media/cups-hero-v2.gif)](/webspatial-academy/labs/p6-airspace/README.md)

- Cups and their rims are found automatically. Each opening holds its airport to scale: the parked and taxiing aircraft fit inside it.
- Click the code under a cup to change its airport. There are about 3,200 to choose from.
- Replay any of the last 14 days. **Local time** plays every cup at the same hour on its own clock, so the evening rushes line up.
- No photo? `preview.html` sets the airports on a table as teacups.

```bash
git clone -b p6-airspace-cups https://github.com/patrick-hanley/pico-workshops.git
cd pico-workshops/webspatial-academy/labs/p6-airspace/start
npm install && npm run dev   # http://localhost:5306/photo.html
```

**[Full write-up, screenshots and options](/webspatial-academy/labs/p6-airspace/README.md)** ·
[Code](/webspatial-academy/labs/p6-airspace/start)

---

This is my lab inside the PICO Workshops project (Claude for Spatial Computing, SF, 2026). The rest of the
workshops live on the main project:
**[RayyanZahid/pico-workshops](https://github.com/RayyanZahid/pico-workshops)** ·
[this fork's copy of the workshops README](/README.md).
