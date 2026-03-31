/**
 * slider.js — Kore Data About Page Slider  v1.0
 * Auto-changes content every 5 seconds.
 * Manual prev/next controls + dot indicators.
 */

(function () {
  'use strict';

  let _slides      = [];
  let _currentIdx  = 0;
  let _autoTimer   = null;
  const INTERVAL   = 5000;

  function init() {
    _slides = Array.from(document.querySelectorAll('.about-slide'));
    if (!_slides.length) return;

    _buildDots();
    _goTo(0);
    _startAuto();

    // Pause auto-play on user hover
    const slider = document.getElementById('about-slider');
    if (slider) {
      slider.addEventListener('mouseenter', _stopAuto);
      slider.addEventListener('mouseleave', _startAuto);
    }
  }

  function _buildDots() {
    const container = document.getElementById('slider-dots');
    if (!container) return;
    container.innerHTML = '';
    _slides.forEach((_, i) => {
      const dot = document.createElement('div');
      dot.className = 'slider-dot' + (i === 0 ? ' active' : '');
      dot.addEventListener('click', () => { _goTo(i); _stopAuto(); _startAuto(); });
      container.appendChild(dot);
    });
  }

  function _goTo(idx) {
    _slides.forEach(s => s.classList.remove('active'));
    _slides[idx].classList.add('active');

    document.querySelectorAll('.slider-dot').forEach((d, i) => {
      d.classList.toggle('active', i === idx);
    });

    _currentIdx = idx;
  }

  function _startAuto() {
    _stopAuto();
    _autoTimer = setInterval(() => {
      _goTo((_currentIdx + 1) % _slides.length);
    }, INTERVAL);
  }

  function _stopAuto() {
    clearInterval(_autoTimer);
    _autoTimer = null;
  }

  /* Public controls wired to HTML buttons */
  window.prevSlide = function () {
    _goTo((_currentIdx - 1 + _slides.length) % _slides.length);
    _stopAuto();
    _startAuto();
  };

  window.nextSlide = function () {
    _goTo((_currentIdx + 1) % _slides.length);
    _stopAuto();
    _startAuto();
  };

  /* Init on DOM ready */
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

})();
