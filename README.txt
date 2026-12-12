3D Rally Racing
Version 1.1.1 - released 2026-12-12 18:19 (Hong Kong time)

WHAT'S NEW IN 1.1.1
- File names are stable again: app.js and style.css (no dates in the
  names), so uploading a new package simply overwrites the old files.
  Only the zip file name carries the version and timestamp.
- One-time tidy-up: if your server/GitHub still has app-20261212.js or
  style-20261212.css from version 1.1.0, delete those two dated files.
  They are no longer used.
- If an installed app still shows an old version, uninstall it, clear
  the site data in Chrome, reload the game once, then install again.

HOW TO PUT IT ON YOUR WEB SERVER
1. Unzip this package.
2. Upload ALL files into the same folder on your web server (no sub-folders),
   overwriting the old copies:
     index.html             - the game page (open this one)
     style.css              - the styles
     app.js                 - the game code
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
