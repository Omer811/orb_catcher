# Eye Motion Prototype

## Run locally

```bash
npm run dev
```

Then open the local Vite URL in a browser with camera access, typically:

```bash
http://localhost:5173
```

## What it does

- Uses the webcam
- Detects one face with MediaPipe Face Landmarker
- Estimates eye motion from iris landmarks
- Draws a responsive p5.js visual target and camera inset
- Supports 4-point calibration with capture-and-confirm steps
- Space bar advances calibration to the next point

## Notes

- Camera access requires a secure context or localhost.
- This is a prototype, not medical-grade eye tracking.
- Calibration uses top-left, top-right, bottom-right, and bottom-left targets.
- The HUD hides after calibration completes. Use `Clear Calibration` to bring it back.

## Deploy To Netlify

This project is already configured for Netlify in `netlify.toml`.

### Option 1: Git-based deploy

1. Push this folder to GitHub, GitLab, or Bitbucket.
2. In Netlify, choose **Add new site**.
3. Choose **Import an existing project**.
4. Connect your repo.
5. Use these settings:
   - Build command: `npm run build`
   - Publish directory: `dist`
6. Deploy the site.

### Option 2: Manual deploy

1. Run:
   ```bash
   npm run build
   ```
2. In Netlify, choose **Add new site**.
3. Choose **Deploy manually**.
4. Upload the `dist` folder.
