3D Rally Racing
Version 1.1.0 - released 2026-12-12 18:04 (Hong Kong time)

WHAT'S NEW IN 1.1.0
- PAUSE and RESET CAR moved to the top-left corner, under the lap times,
  so they are no longer hidden behind the GAS pedal in landscape.
- Steering is now a virtual analog joypad: slide the knob left/right,
  a little for a gentle turn, all the way for full lock. It springs back
  to centre when released. Tilt and keyboard steering still work.
- Real weather: tap MY WEATHER in the menu (or build My Streets) and the
  race matches your real sky - sunny, cloudy, foggy, raining, windy or
  snowing, with wet/slippery roads, fog, wind gusts pushing the car,
  rain/snow particles and thunderstorm lightning. Weather data comes
  from Open-Meteo; your location is sent there for the forecast.
- Fixed a start-up runtime error caused by stale cached game code: the
  script and stylesheet now have dated file names
  (app-20261212.js / style-20261212.css) so browsers fetch fresh copies,
  and button wiring no longer crashes if an element is missing.

HOW TO PUT IT ON YOUR WEB SERVER
1. Unzip this package.
2. Upload ALL files into the same folder on your web server (no sub-folders):
     index.html             - the game page (open this one)
     style-20261212.css     - the styles
     app-20261212.js        - the game code
     three.min.js           - the 3D engine library
     favicon.ico            - icon for browser tab / bookmark / shortcut
     icon-192.png           - app icon (192x192)
     icon-512.png           - app icon (512x512)
     icon-maskable-512.png  - app icon for Android home screen
     apple-touch-icon.png   - icon for iPhone/iPad home screen
     manifest.webmanifest   - tells the browser the app name and icons,
                              so shortcuts use the rally car icon
     README.txt             - this file
3. Open index.html in a browser, e.g. https://your-server.example/rally/index.html
   If you are replacing an older version in the same folder, the old
   app.js / style.css are no longer used and can be deleted.

THE ICON / MAKING A SHORTCUT
- The orange rally car icon shows in the browser tab and in bookmarks.
- Desktop shortcut: in Chrome/Edge open the game, then menu > Save and
  share > Create shortcut (or Install app). The shortcut gets the rally
  car icon and the name "Dirt Rally".
- iPhone/iPad: Safari > Share > Add to Home Screen.
- Android: Chrome menu > Add to Home screen / Install app.

GOOD TO KNOW
- Serve it over HTTPS. Phones only allow location (My Streets, weather)
  and tilt steering on secure (https) pages, and the install/shortcut
  icon too.
- My Streets needs internet: it loads the real map around the player from
  OpenStreetMap when the player taps BUILD MY TRACK. Weather also needs
  internet (Open-Meteo).
- Random Mountain works fully offline once the page has loaded.
- Best played with the phone turned sideways (landscape).
