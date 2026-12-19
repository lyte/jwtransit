# JWTransit

JWTransit is a small phone-first website for one congregation. Upload a JW Library `.jwlplaylist` at home, or create one from a song and pictures, see the videos and images in it, add or replace the song, rename it, then download the file at the Kingdom Hall and import it into JW Library.

The last 12 playlists stay on the server. Everyone who opens the site sees the same list. Nothing is stored in the phone.

Song titles and lengths come from jw.org in the language you pick in Settings. The cover art is the same picture in every language. English is the default. A 4-digit PIN is optional and off until you turn it on.

## Install on CasaOS

You need CasaOS open in a browser on your home server (a ZimaBoard, ZimaBlade, Raspberry Pi 5, or anything else that runs Docker).

1. Open your CasaOS home screen.
2. In **Apps**, click the **+** button.
3. Choose **Install a customized app**.
4. At the top right, click **Import**, then **Docker Compose**.
5. Paste the compose file below. It is also saved as `docker-compose.yml` in this project.
6. Check the port. JWTransit is published on host port **7787**, and the container listens on **7797** (`7787:7797`). That stays clear of Phil-ament (7720 and 7730), SmugglerWars (7747 and 7757), and 3WORDS (7767 and 7777). If 7787 is already in use, change only the number on the left.
7. Click **Submit**, then **Install**.
8. When it finishes, click the **JWTransit** tile.

Playlists and the PIN are kept in the app data folder. In CasaOS **Files**, that is **AppData**, then **jwtransit**, then **data**. You do not need to edit anything in there.

The container needs a way to reach jw.org the first time you pick a song in a language. After that, the song list and cover art are kept in the data folder.

Menu names can differ a little between CasaOS versions. The path above is the custom install that imports a Docker Compose file.

### Compose file

```yaml
name: jwtransit
services:
  jwtransit:
    image: ghcr.io/lyte/jwtransit:latest
    container_name: jwtransit
    restart: unless-stopped
    ports:
      - "7787:7797"
    volumes:
      - /DATA/AppData/jwtransit/data:/data
    # Optional. Public address used for link previews. Include
    # https:// or http:// and leave off the trailing slash. Leave this
    # commented out on a home network.
    # environment:
    #   - PUBLIC_URL=https://jwtransit.example.com
    x-casaos:
      envs: []
      ports:
        - container: "7797"
          host: "7787"
          description:
            en_us: Web port for JWTransit
x-casaos:
  architectures:
    - amd64
    - arm64
  main: jwtransit
  title:
    en_us: JWTransit
  tagline:
    en_us: Take a JW Library playlist from home to the Kingdom Hall
  icon: https://raw.githubusercontent.com/lyte/jwtransit/main/public/icons/icon-512.png
  port_map: "7787"
```

## Docker

The public image is `ghcr.io/lyte/jwtransit`. It is built for amd64 (most PCs, a ZimaBoard, or a ZimaBlade) and arm64 (a Raspberry Pi). GitHub Actions publishes it on every push to `main` and on tags.

```bash
docker compose up -d
```

Then open `http://localhost:7787`.

To keep the data folder next to the compose file instead of under CasaOS AppData, change the volume line to:

```yaml
- ./jwtransit-data:/data
```

The first time the image is published, GitHub may leave the package private. The workflow tries to make it public. If that step cannot, open the package on GitHub, then **Package settings**, **Change visibility**, **Public**.

To build the image yourself:

```bash
docker build -t ghcr.io/lyte/jwtransit:latest .
docker compose up -d
```

## Using it

1. In JW Library, share a playlist and save the `.jwlplaylist` file.
2. Open JWTransit and press **UPLOAD**, or press **CREATE PLAYLIST** to build one from a name, an optional song, and pictures.
3. The playlist shows how many videos and images it has, with a thumbnail for each item. **Download**, **Edit**, and **Delete** act on the whole playlist.
4. **Edit** uses the same screen as Create Playlist: a name field, the song locked first, and the other items with reorder and delete controls. **ADD SONG** and **ADD IMAGE** sit above **SAVE**. A playlist has one song, and it is always first. Adding a song replaces the one already there. You can delete the song, delete or reorder videos, audio, and images, and add new pictures. **SAVE** lights up after a change.
5. **CREATE PLAYLIST** asks for a name, then **ADD SONG** and **ADD IMAGE**. Images can be reordered. **SAVE** writes a schema-16 `.jwlplaylist` into the same shared list. New JPEG or PNG pictures are fitted onto a black 1920×1080 frame in the browser before they are uploaded.
6. **Download** gives you the updated file to import on the Kingdom Hall device.
7. Older uploads are listed under **Recent playlists**. The server keeps 12. The oldest is removed when you upload or create a 13th.

The gear at the top right opens Settings:

- **Song language.** This sets the title, the length, and the language number written into the song. The cover does not change.
- **Login with PIN.** Off by default. It is a 4-digit PIN with no username. The PIN is stored hashed in the data folder, never as the four digits. After several wrong tries the site slows down and then waits before another try. Over HTTPS the sign-in cookie is marked Secure.
- **Dark mode.** System, Light, or Dark, remembered on this device the same way 3WORDS does. System follows the phone.

You can add the site to a phone's home screen. Installing from outside your house needs HTTPS (a Cloudflare tunnel works). On the home network, over plain HTTP, it still works in the browser.

Link previews use `jwtransit-share.jpg` (1200×630). `jwtransit-share@2x.jpg` is the same picture at 2400×1260. The address in the preview is chosen per request. Set `PUBLIC_URL` when the site is reached through a tunnel and the proxy does not send `X-Forwarded-Proto` and `X-Forwarded-Host`. Otherwise those headers are used, and a direct visit uses the request itself. Leave `PUBLIC_URL` commented out on a home network. Include `https://` or `http://` and leave off the trailing slash.

While the PIN is off, anyone who can open the address can see and change the playlists.

## Develop

You need Node.js 22.

```bash
npm install
npm test
npm start
```

`npm start` serves the site at `http://localhost:7797` and stores data in `./data`. `npm test` checks the playlist editor against the sample `.jwlplaylist` files in `test/fixtures`, including a song swap that matches a file already imported into JW Library.

Headings use [Inter](https://rsms.me/inter/), bundled in the app so the first screen does not wait on a font download, under the SIL Open Font License (`public/licenses/Inter-OFL.txt`).
