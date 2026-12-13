// Backdrops the demo projects add to their stage (`backdrops` of a demo in amoled.mjs / box.mjs). The sky was
// first drawn by hand into both boards' sprites.sb3 (session 16), and a rebuild dropped it (TODO 110). Keep the
// text exactly as it is: its md5 is the asset id the projects already use.
export const SKY =
  '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="360" viewBox="0 0 480 360">\n' +
  '<defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1d3f8a"/><stop offset="1" stop-color="#63b3ed"/></linearGradient></defs>\n' +
  '<rect width="480" height="360" fill="url(#sky)"/>\n' +
  '<circle cx="380" cy="80" r="36" fill="#ffd166"/>\n' +
  '<path d="M0 300 Q120 240 240 300 T480 300 V360 H0 Z" fill="#2f855a"/>\n' +
  '</svg>\n'
