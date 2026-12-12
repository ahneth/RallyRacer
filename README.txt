3D Rally Racing
Version 1.0.1 - released 2026-12-12 16:44 (Hong Kong time)

HOW TO PUT IT ON YOUR WEB SERVER
1. Unzip this package.
2. Upload ALL files into the same folder on your web server (no sub-folders):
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
- Serve it over HTTPS. Phones only allow location (My Streets) and tilt
  steering on secure (https) pages, and the install/shortcut icon too.
- My Streets needs internet: it loads the real map around the player from
  OpenStreetMap when the player taps BUILD MY TRACK.
- Random Mountain works fully offline once the page has loaded.
- Best played with the phone turned sideways (landscape).
