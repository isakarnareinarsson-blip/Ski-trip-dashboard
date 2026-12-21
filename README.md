# Trysil trip app

A private, phone-first page for a ski trip: charging plans for two electric cars, mountain weather and webcams, pings to gather the group, a ski leaderboard, cabin details and lists, and a games section.

You need the group code to see anything. The code in this repo is public; the trip's private details are only in the database.

## Run it on your computer

```bash
python3 -m http.server 4173 --bind 127.0.0.1
```

Then open http://localhost:4173/.

## Test the charging planner

```bash
node --test tests/
```

## Parts

- `index.html`, `css/`, `js/`: the app, plain web files with no build step
- `js/data/`: routes and chargers
- `sw.js`: offline copy and phone notifications
- `supabase/`: the database setup and the two small server functions (webcam list and notifications)

How it is put together: [docs/BUILD.md](docs/BUILD.md).
