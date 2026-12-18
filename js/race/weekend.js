// F1 Manager 26: the race weekend around the race (fm_race_engineer). Pure, runs under Node.
//
// One place for what a weekend needs besides the race itself:
//   weather     weekendWeather({ circuitId, date, seed, sessions }) once per weekend, sessionWeather(ww, sessionId) -> config.weather
//   practice    PROGRAMMES (setup, qualiSim, raceSim, tyreData), practicePlan(), prepEffect(prep),
//               practiceStart(config, driverId, teamId) and practiceExpect(staff) (where a car starts with its people, and where a simulated hour ends)
//   qualifying  qualifyingFormat(cars, sprint), tyreAllocation(type), runAdvice({ ... }) for the send-out call
//   sessions    simulateSession(config) for every type (re-exported from the model)
// The sessions themselves run in js/race/model.js (race, sprint) and js/race/timed.js (practice, qualifying).
import * as SIM from '../sim.js';
import * as WX from './weather.js';
import * as TIMED from './timed.js';
import { simulateSession, createRace } from './model.js';

export { simulateSession, createRace };
export const { weekendWeather, sessionWeather, seasonRain, rainChance, rainLabel, CROSSOVER, CLIMATE, bestClass } = WX;
export const { PROGRAMMES, sessionLength, practiceStart, practiceExpect } = TIMED;

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const MINUTES = { quali: [18, 15, 12], sprintQuali: [12, 10, 8] };

/** The knockout format: segments with length, how many cars go through and the tyre rule. */
export function qualifyingFormat(cars = 22, sprint = false) {
  const names = sprint ? ['SQ1', 'SQ2', 'SQ3'] : ['Q1', 'Q2', 'Q3'];
  const out = Math.max(0, Math.round((cars - 10) / 2)), mins = MINUTES[sprint ? 'sprintQuali' : 'quali'];
  const through = [Math.max(10, cars - out), 10, 0];
  return names.map((name, i) => ({
    name, minutes: mins[i], cars: i === 0 ? cars : through[i - 1], through: through[i], out: i === 2 ? 0 : (i === 0 ? cars : through[0]) - through[i],
    compound: sprint ? (i < 2 ? 'M' : 'S') : null,          // sprint qualifying: Medium in SQ1 and SQ2, Soft in SQ3, when the track is dry
  }));
}

/** New sets a car has for a session (a used set can always be refitted). */
export function tyreAllocation(type) {
  return type === 'sprintQuali' ? { S: 1, M: 2, H: 0, I: 3, W: 2 } : type === 'practice' ? { S: 2, M: 2, H: 1, I: 2, W: 2 } : { S: 5, M: 1, H: 0, I: 3, W: 2 };
}

/** The usual hour of practice for a car: the order the AI engineer runs the programmes in. */
export function practicePlan({ rookie = false, wet = false } = {}) {
  const ids = wet ? ['setup', 'raceSim', 'setup'] : rookie ? ['setup', 'raceSim', 'qualiSim'] : ['setup', 'raceSim', 'qualiSim', 'tyreData'];
  return ids.map((id) => PROGRAMMES[id]);
}

/** What the weekend's prep is worth on Sunday. prep: { setup, knowledge, tyreData } on 0..1, 0.5 is neutral. */
export function prepEffect(prep) {
  const p = prep || {}, v = (k) => clamp(p[k] == null ? 0.5 : p[k], 0, 1) - 0.5;
  return {
    pace: -(v('setup') * 0.0024 + v('knowledge') * 0.0012),          // share of a lap: a perfect setup is worth about a tenth at Monza
    wear: 1 - v('tyreData') * 0.08,                                  // tyre wear multiplier
  };
}

/**
 * The send-out call in qualifying. Returns what a good engineer would do now for one car.
 *   { clock, lapTime, outLap, sets, wetness, trend, segment, sprint, onTrack }  ->  { go, compound, laps, lastChance, text }
 */
export function runAdvice({ clock = 0, lapTime = 90, outLap = 0, sets = {}, wetness = 0, trend = 0, segment = 0, sprint = false, onTrack = 0 } = {}) {
  const out = outLap || lapTime * 1.28, need = out + 4;                       // seconds from the garage to the start of a flying lap
  const cls = WX.bestClass(wetness);
  const compound = cls === 'slick' ? (sprint ? (segment < 2 ? 'M' : 'S') : 'S') : cls;
  const lastChance = clock <= need + 22 && clock >= need;
  if (clock < need) return { go: false, compound, laps: 1, lastChance: false, text: 'No time left for another lap.' };
  if (cls !== 'slick') {
    const drying = trend < -0.02;
    return { go: !drying || lastChance, compound, laps: 2, lastChance, text: drying ? 'The track is drying. The last lap of the segment will be the quickest.' : trend > 0.02 ? 'The rain is getting heavier. Set a lap now.' : 'Wet track. Stay out and keep improving.' };
  }
  if (trend > 0.02) return { go: true, compound, laps: 1, lastChance, text: 'Rain is on the way. Set a lap now.' };
  if (lastChance) return { go: true, compound, laps: 1, lastChance, text: 'Last chance: go now to start a lap before the flag.' };
  const late = clock < need + lapTime + 75;
  return { go: late || onTrack < 6, compound, laps: 1, lastChance, text: late ? 'The track is at its best now. Go.' : onTrack < 6 ? 'The track is clear. A banker lap now, then one more at the end.' : 'Traffic is heavy. Wait for a gap.' };
}

/** Reference lap for a car in qualifying trim (dry, new Softs). */
export const referenceLap = (circuitId, entry) => SIM.lapTime(SIM.circuitInfo(circuitId), entry, { compound: 'S', mode: 'quali' });

export default { simulateSession, createRace, weekendWeather, sessionWeather, seasonRain, rainChance, rainLabel, CROSSOVER, PROGRAMMES, sessionLength, qualifyingFormat, tyreAllocation, practicePlan, prepEffect, practiceStart, practiceExpect, runAdvice, referenceLap };
