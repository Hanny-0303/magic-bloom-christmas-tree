'use strict';

const winterDrift = (() => {
  const turn = Math.PI * 2;
  const fraction = value => value - Math.floor(value);
  const unit = (index, pass, channel) =>
    fraction(Math.sin((index + 11) * 12.9898 + (pass + 3) * 78.233 + channel * 43.761) * 43758.5453);

  function sample(index, pass, time, duration, width, height, margin, windResponse, now) {
    const progress = Math.max(0, time / duration);
    const elapsed = time / 1000;
    const intensity = .65 + unit(index, pass, 2) * .7;
    const origin = .065 + .87 * fraction(index * .618033989 + pass * .381966011 + .09);
    const phase = unit(index, pass, 3) * turn;
    const initialWind = Math.sin((now - time) * .00064);
    const wind = Math.sin(now * .00064);
    const gust = Math.min(width * .145, 142) * windResponse * intensity;
    const sideways = (unit(index, pass, 4) - .5) * Math.min(width * .23, 225);
    const drift = gust * ((wind - initialWind) * .5
      + .37 * (Math.sin(elapsed * .72 + phase) - Math.sin(phase)))
      + sideways * progress;
    const x = width * origin + drift;
    const reflection = Math.abs(x / width) % 2;
    return {
      x: width * (reflection <= 1 ? reflection : 2 - reflection),
      y: -margin + (height + margin * 2) * (.82 * progress + .18 * progress ** 2)
        + Math.sin(elapsed * 1.37 + phase) * 12 * windResponse * Math.sin(Math.PI * Math.min(1, progress)),
      phase: elapsed * .94 * intensity + phase,
      size: unit(index, pass, 5),
      back: unit(index, pass, 6) < .38,
    };
  }

  return { sample, unit };
})();
