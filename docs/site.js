'use strict';
(() => {
  const video = document.querySelector('#hardware video');
  const track = video.querySelector('track');
  if (location.protocol === 'file:') {
    const vtt = document.getElementById('caption-text').textContent;
    const localTrack = URL.createObjectURL(new Blob([vtt], {type:'text/vtt'}));
    track.src = localTrack;
    window.addEventListener('pagehide', e => {if(!e.persisted) URL.revokeObjectURL(localTrack)});
  } else track.src = track.dataset.file;
  const chapters = Array.from(document.querySelectorAll('.chapters button'));
  const current = () => {
    const at = video.currentTime;
    for (const [i,button] of chapters.entries()) {
      if (at >= Number(button.dataset.start) && (i === chapters.length - 1 || at < Number(chapters[i+1].dataset.start))) {
        button.setAttribute('aria-current', 'true');
      } else button.removeAttribute('aria-current');
    }
  };
  chapters.forEach(button => button.addEventListener('click', () => {
    video.currentTime = Number(button.dataset.start);
    current();
    if (innerWidth < 761) {
      video.scrollIntoView({block:'center',behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'});
    }
    video.play().catch(() => video.focus());
  }));
  video.addEventListener('timeupdate', current);
  video.addEventListener('seeked', current);
})();
