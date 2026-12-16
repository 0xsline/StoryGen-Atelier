const express = require('express');
const {
  generateStoryboard, config, preview, upload, review, uploadAudio, mix, dub,
  generateVideoFromStoryboard,
  planChunks,
  generateVideosForSegments,
  stitchVideos,
  regenerateShotImage,
} = require('../controllers/storyboardController');

const router = express.Router();

router.get('/config', config);
router.post('/asset', upload);
router.post('/preview', preview);
router.post('/review', review);
router.post('/audio', express.raw({ type: 'application/octet-stream', limit: '32mb' }), uploadAudio);
router.post('/mix', mix);
router.post('/dub', dub);
router.post('/generate', generateStoryboard);
router.post('/generate-video', generateVideoFromStoryboard);
router.post('/regenerate-shot', regenerateShotImage);
router.post('/chunk-plan', planChunks);
router.post('/generate-videos', generateVideosForSegments);
router.post('/stitch', stitchVideos);

module.exports = router;
