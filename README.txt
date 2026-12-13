3D Rally Racing
Version 1.2.0 - released 2026-12-13 10:49 (Hong Kong time)

WHAT'S NEW IN 1.2.0
- Auto-updating: the game now updates itself. A new file, sw.js (the
  update manager), checks the server every time you open the game or
  switch back to it. If a newer release is there, it downloads it and
  refreshes automatically - from the menu/finish screen straight away,
  mid-race it waits and shows a "New version ready - tap to update"
  banner instead of interrupting your race.
- It also keeps a copy of the game on the device, so the game still
  opens offline. Weather and My Streets still need internet, as before.
- File names stay stable (app.js, style.css, sw.js - no dates), so
  uploading a new package simply overwrites the old files. Only the
  zip file name carries the version and timestamp.
- The menu shows "Version 1.2.0" so you can check at a glance which
  release you are running.

ONE-TIME STEP FOR THIS RELEASE
Your currently installed copy (1.1.1 or older) has no update manager
yet, so it cannot fetch this release by itself. After uploading this
package:
1. Open the game in a normal Chrome tab and refresh once (or clear the
   installed app's storage once), and check the menu says
   "Version 1.2.0".
2. If the installed app still shows the old version after that,
   uninstall it, clear the site data in Chrome, reload the game once,
   then install again.
From this release on, future updates should arrive on their own -
no uninstalling, no clearing data.
(Old tidy-up, only if you never did it: delete app-20261212.js and
style-20261212.css from the server/GitHub if they are still there.)

HOW TO PUT IT ON YOUR WEB SERVER
1. Unzip this package.
2. Upload ALL files into the same folder on your web server (no
   sub-folders), overwriting the old copies:
     index.html             - the game page (open this one)
     style.css              - the styles
     app.js                 - the game code
     three.min.js           - the 3D engine library
     sw.js                  - the auto-update manager (new in 1.2.0;
                              must sit next to index.html)
     favicon.ico            - icon for browser tab / bookmark / shortcut
     icon-192.png           - app icon (192x192)
     icon-512.png           - app icon (512x512)
     icon-maskable-512.png  - app icon for Android home screen
     apple-touch-icon.png   - icon for iPhone/iPad home screen
     manifest.webmanifest   - tells the browser the app name and icons,
                              so shortcuts use the rally car icon
     README.txt             - this file
3. Open index.html in a browser, e.g. https://your-server.example/rally/index.html

THE ICON / MAKING A SHORTCUT
- The orange rally car icon shows in the browser tab and in bookmarks.
- Desktop shortcut: in Chrome/Edge open the game, then menu > Save and
  share > Create shortcut (or Install app). The shortcut gets the rally
  car icon and the name "Dirt Rally".
- iPhone/iPad: Safari > Share > Add to Home Screen.
- Android: Chrome menu > Add to Home screen / Install app.

GOOD TO KNOW
- Serve it over HTTPS. Phones only allow location (My Streets, weather),
  tilt steering, the install/shortcut icon and the auto-update manager
  on secure (https) pages.
- My Streets needs internet: it loads the real map around the player
  from OpenStreetMap when the player taps BUILD MY TRACK. Weather also
  needs internet (Open-Meteo).
- Random Mountain works fully offline once the page has loaded.
- Best played with the phone turned sideways (landscape).
