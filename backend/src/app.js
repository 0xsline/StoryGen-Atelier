const express = require('express');
console.log("Starting app.js...");
const dotenv = require('dotenv');
if (require.main === module) dotenv.config();

const cors = require('cors');

// Route outbound HTTP(S) through a proxy if the environment provides one.
const proxyUrl = process.env.HTTPS_PROXY || process.env.https_proxy ||
  process.env.HTTP_PROXY || process.env.http_proxy ||
  process.env.ALL_PROXY || process.env.all_proxy;
if (proxyUrl) {
  const { ProxyAgent, setGlobalDispatcher } = require('undici');
  setGlobalDispatcher(new ProxyAgent(proxyUrl));
  console.log('Using proxy for outbound HTTP(S) requests.');
}

const storyboardRoutes = require('../src/routes/storyboardRoutes');
const galleryRoutes = require('../src/routes/galleryRoutes');
const videoLogRoutes = require('../src/routes/videoLogRoutes');
const storyboardLogRoutes = require('../src/routes/storyboardLogRoutes');

const app = express();
const port = process.env.PORT || 3005;

// Block cross-site browser requests before they can submit model work on the local server.
app.use((req, res, next) => {
  const origin = req.get('Origin');
  if (!origin || /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(origin) ||
      origin === process.env.FRONTEND_ORIGIN || origin === process.env.PUBLIC_API_ORIGIN) return next();
  return res.status(403).json({ error: '请配置 FRONTEND_ORIGIN' });
});
app.use(cors({ origin: true }));
app.use(express.json({ limit: '20mb' })); // For parsing application/json (allow bigger payload for base64 images)
const { assetDir, videoDir } = require('./services/assets');
app.use('/assets', express.static(assetDir, { immutable: true, maxAge: '1y' }));
app.use('/videos', express.static(videoDir));

// Use storyboard routes
app.use('/api/storyboard', storyboardRoutes);
app.use('/api/gallery', galleryRoutes);
app.use('/api/video-logs', videoLogRoutes);
app.use('/api/storyboard-logs', storyboardLogRoutes);

app.get('/', (req, res) => {
  res.send('StoryGenApp Backend is running!');
});

module.exports = app;
if (require.main === module) app.listen(port, process.env.HOST || '127.0.0.1', () => {
  console.log(`StoryGenApp Backend listening at http://localhost:${port}`);
});
