/*
 * The public viewer's TV player. It runs in a sandboxed frame of its own (no access to the
 * page around it, its storage or the chat sign-in), because playing a broadcaster's stream
 * means fetching from that broadcaster's servers, which the page itself may never do.
 * build.mjs puts this and hls.js into one file, tv-player.html, whose policy runs nothing else.
 *
 * In:  {tv: 'load', url, muted} | {tv: 'mute', muted} | {tv: 'play'} | {tv: 'pause'}
 * Out: {tv: 'ready' | 'playing' | 'waiting' | 'blocked' | 'failed'}
 */
(function () {
  'use strict';
  var video = document.querySelector('video');
  var hls = null;
  var started = false;
  var recovering = false;

  function tell(what) {
    window.parent.postMessage({ tv: what }, '*');
  }
  function play() {
    var p = video.play();
    if (p) {
      p.catch(function (err) {
        if (err && err.name === 'NotAllowedError') tell('blocked');
      });
    }
  }
  function load(url) {
    var parsed;
    try {
      parsed = new URL(url);
    } catch (e) {
      return tell('failed');
    }
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return tell('failed');
    if (hls) hls.destroy();
    hls = null;
    started = false;
    recovering = false;
    if (window.Hls && window.Hls.isSupported()) {
      // Captions off: many news feeds burn subtitles into the picture.
      hls = new window.Hls({ enableWorker: true, enableCEA708Captions: false, enableWebVTT: false, renderTextTracksNatively: false });
      hls.on(window.Hls.Events.ERROR, function (_e, data) {
        if (!data.fatal) return;
        if (started && !recovering) {
          // A network blip in a running broadcast should not end the channel.
          recovering = true;
          if (data.type === window.Hls.ErrorTypes.MEDIA_ERROR) hls.recoverMediaError();
          else hls.startLoad();
          setTimeout(function () {
            recovering = false;
          }, 30000);
          return;
        }
        tell('failed');
      });
      hls.loadSource(parsed.href);
      hls.attachMedia(video);
    } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = parsed.href;
    } else {
      return tell('failed');
    }
    play();
  }

  video.addEventListener('playing', function () {
    started = true;
    video.controls = true;
    tell('playing');
  });
  video.addEventListener('waiting', function () {
    tell('waiting');
  });
  video.addEventListener('error', function () {
    if (!hls) tell('failed');
  });
  window.addEventListener('message', function (e) {
    if (e.source !== window.parent || !e.data) return;
    if (e.data.tv === 'load' && typeof e.data.url === 'string') {
      video.muted = Boolean(e.data.muted);
      load(e.data.url);
    } else if (e.data.tv === 'mute') video.muted = Boolean(e.data.muted);
    else if (e.data.tv === 'play') play();
    else if (e.data.tv === 'pause') video.pause();
  });
  tell('ready');
})();
