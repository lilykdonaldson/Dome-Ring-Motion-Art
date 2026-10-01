# Dome Ring Motion Art

A simple, front-end-only classroom tool for turning one piece of artwork into a three-layer planetarium animation.

## What it does

- accepts an inner circle mask, a middle ring mask, and an artwork image
- reads transparency from the two PNG masks to separate the artwork
- rotates the outer ring and inner circle clockwise
- rotates the middle ring counter-clockwise
- uses the uploaded frame positions as the two cut boundaries
- centers and scales the artwork around those frames to fill the dome without seams
- creates and downloads a three-minute, 2048 × 2048 MP4
- processes every file locally in the browser

The finished motion uses two turns over three minutes—one full turn every 90 seconds. The app measures the uploaded masks, uses their shared center to position and scale the artwork, and adds a tiny overlap between layers so rotation cannot expose gaps. If the two masks appear to be the same size, it estimates a smaller inner circle and tells the user.

## Run locally

Node.js 22.13 or newer is required.

```bash
npm install
npm run dev
```

Vite prints the local address in the terminal. Use a current version of Chrome or Edge because MP4 creation requires WebCodecs.

## Publish with GitHub Pages

1. Create a GitHub repository named exactly `Dome-Ring-Motion-Art`.
2. Add that repository as this folder's `origin` remote and push the `main` branch.
3. In the GitHub repository, open **Settings → Pages** and set **Source** to **GitHub Actions** if it is not already selected.
4. The included workflow builds and publishes the site automatically on every push to `main`.

The expected Pages address is:

```text
https://YOUR-GITHUB-USERNAME.github.io/Dome-Ring-Motion-Art/
```

## Verify the project

```bash
npm test
```

This creates the static `dist` folder and checks that all GitHub Pages paths are correct.
