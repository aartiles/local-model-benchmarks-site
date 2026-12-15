// src/race.js — the race simulation, independent of the browser.
//
// createRace(stage) returns a deterministic run state that the frame loop
// (T006) steps with input and elapsed seconds. Conventions match
// src/stage.js: meters, +y up, distance is arc length s along the route,
// lateral is meters right of the centerline (positive = right).
//
// States (R24): 'ready' before the run starts, 'driving' while the clock
// runs, 'paused' while frozen. The clock starts on the first throttle
// input (R17). Impacts (R20/R21) are charged here: contact onset at a road
// edge, cone or barrier slows the car and adds exactly two seconds, with
// continuous contact counting once and separate identities. Road edges are
// half-planes at ±roadWidth/2; cones and barriers are the route-frame
// rectangles in stage.hazards, inflated by the car's half-width (1.2 m) and
// swept between step endpoints so a crossing caught between samples still
// charges. Carried contact is replaced every step with exactly the hazards
// overlapping the new endpoint, so separation re-arms even when a charged
// sweep ended outside. Checkpoints and the terminal result (T023, R19/R22):
// stage.checkpoints is an ordered list of arc-length gates whose last entry
// is the finish; a checkpoint counts passed once distance reaches its s, so
// one step can pass several closely spaced gates. Reaching the finish while
// driving freezes a terminal result (official time, impacts, medal) that
// later steps cannot change. `time` stays pure elapsed driving seconds;
// `officialTime = time + penalty` is what the HUD and scoring show.

const MAX_SPEED = 42;      // m/s (~151 km/h) at full throttle on the straight
const ACCEL = 8;           // m/s^2 flat-out acceleration
const BRAKE_DECEL = 14;    // m/s^2 braking
const COAST_DECEL = 1.6;   // m/s^2 engine drag when off throttle
const STEER_RATE = 7;      // m/s lateral at full steering authority
const STEER_SPEED = 8;     // m/s at which steering reaches full authority
const CONTACT_SLOW = 0.85; // speed multiplier at any contact onset
const CAR_HALF = 1.2;      // car half-width/length for hazard inflation
// T051 (R13/R16/R20/R21/R42): sustained outward steer at a road edge is
// recoverable. The car can push at most SHOULDER metres past the edge —
// wider than its 1.2 m half-footprint so it straddles the edge on the
// shoulder, narrow enough (21% of the 7 m road) that the pavement stays
// in reach and full inward steer returns it inside the edge in under
// 0.25 s. Lateral travel is clamped there; the edge contact itself, the
// speed cut and the two-second charge are unchanged, so a continuous
// encounter still counts exactly once.
const SHOULDER = 1.5;      // meters of recoverable shoulder past each edge
const GOLD_TIME = 115;     // 1:55 — gold at or under this official time (R22)
const SILVER_TIME = 135;   // 2:15 — silver above gold through this (R22)

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

// Medal for an official race time in seconds (R22): gold at 1:55 or
// faster, silver above 1:55 through 2:15, bronze above 2:15.
export function medalForTime(officialTime) {
  if (officialTime <= GOLD_TIME) return 'gold';
  if (officialTime <= SILVER_TIME) return 'silver';
  return 'bronze';
}

export function createRace(stage) {
  const initial = () => ({
    state: 'ready',
    time: 0,       // elapsed driving seconds (R17: starts with throttle)
    distance: 0,   // arc length along the route, meters
    lateral: 0,    // offset right of centerline, meters
    speed: 0,      // forward speed, m/s
    penalty: 0,    // impact seconds added (R21)
    impacts: 0,    // distinct impact count (R20/R21)
    // Ids of hazards (edges and objects) whose region contains the
    // current endpoint; only the current endpoint state is retained
    // across steps, so separation always re-arms.
    contacting: [],
    checkpointsPassed: 0, // gates whose s the car has reached (R19)
    result: null,         // terminal race result, set at the finish (R22)
  });

  let sim = initial();

  // Ordered checkpoint gates from the stage; the last is the finish.
  const checkpoints = (stage.checkpoints && stage.checkpoints.length)
    ? stage.checkpoints.slice()
    : [stage.length];

  // Road edges are half-planes in stage coordinates: a step from outside
  // contact reaches the edge exactly when its endpoint is in contact, so
  // the endpoint test is exact for onset and for carry.
  const edgeAt = (lateral) => {
    const half = stage.roadWidth / 2;
    if (lateral >= half) return 'edge-right';
    if (lateral <= -half) return 'edge-left';
    return null;
  };

  // Inflated route-frame rectangle for a hazard: the car's footprint
  // (CAR_HALF in s and lateral) expanded around the hazard's own half
  // extents. Contact is measured against this box in (s, lateral).
  const hazardRect = (h) => ({
    sMin: h.s - h.halfLength - CAR_HALF,
    sMax: h.s + h.halfLength + CAR_HALF,
    lMin: h.lateral - h.halfWidth - CAR_HALF,
    lMax: h.lateral + h.halfWidth + CAR_HALF,
  });
  const rects = (stage.hazards || []).map((h) => ({ id: h.id, r: hazardRect(h) }));

  const inside = (r, s, lat) => s >= r.sMin && s <= r.sMax && lat >= r.lMin && lat <= r.lMax;

  // Liang-Barsky: does the segment (s0,lat0)->(s1,lat1) intersect the
  // axis-aligned rectangle r (including touching its boundary)?
  const sweepHits = (r, s0, lat0, s1, lat1) => {
    let t0 = 0, t1 = 1;
    const ds = s1 - s0, dl = lat1 - lat0;
    const clip = (p, q) => {
      if (p === 0) return q >= 0;
      const t = q / p;
      if (p < 0) {
        if (t > t1) return false;
        if (t > t0) t0 = t;
      } else {
        if (t < t0) return false;
        if (t < t1) t1 = t;
      }
      return true;
    };
    return clip(-ds, s0 - r.sMin) && clip(ds, r.sMax - s0) &&
      clip(-dl, lat0 - r.lMin) && clip(dl, r.lMax - lat0) && t0 <= t1;
  };

  const race = {
    stage,

    get state() { return sim.state; },
    get time() { return sim.time; },
    get distance() { return sim.distance; },
    get lateral() { return sim.lateral; },
    get speed() { return sim.speed; },
    get penalty() { return sim.penalty; },
    get impacts() { return sim.impacts; },
    get officialTime() { return sim.time + sim.penalty; },
    get contacting() { return sim.contacting.slice(); },
    get checkpointsPassed() { return sim.checkpointsPassed; },
    get checkpointCount() { return checkpoints.length; },
    // Terminal result (a frozen snapshot taken at the finish) or null
    // while the race is unfinished.
    get result() { return sim.result ? { ...sim.result } : null; },

    // World pose of the car: route point at (distance, lateral).
    get pose() { return stage.pointAt(sim.distance, sim.lateral); },

    // Advance the simulation by dt seconds with { throttle, brake, steer }
    // (throttle/brake 0..1, steer -1..1). Paused steps do nothing.
    step(dt, input = {}) {
      if (!(dt > 0) || sim.state === 'paused' || sim.state === 'finished') return;
      const throttle = clamp(input.throttle || 0, 0, 1);
      const brake = clamp(input.brake || 0, 0, 1);
      const steer = clamp(input.steer || 0, -1, 1);

      if (sim.state === 'ready') {
        if (throttle <= 0) return; // R17: the clock starts on first throttle
        sim.state = 'driving';
      }

      sim.time += dt;

      let accel = throttle * ACCEL * (1 - sim.speed / MAX_SPEED);
      if (brake > 0) accel -= brake * BRAKE_DECEL;
      else accel -= COAST_DECEL * (sim.speed / MAX_SPEED);
      sim.speed = clamp(sim.speed + accel * dt, 0, MAX_SPEED);

      const prevS = sim.distance;
      const prevLat = sim.lateral;
      sim.distance = Math.min(stage.length, prevS + sim.speed * dt);

      const authority = Math.min(1, sim.speed / STEER_SPEED);
      const limit = stage.roadWidth / 2 + SHOULDER;
      sim.lateral = clamp(prevLat + steer * STEER_RATE * authority * dt, -limit, limit);

      // Impact accounting (R20/R21): charge each distinct contact onset
      // once — exactly two seconds and a speed cut. Onset is a road-edge
      // endpoint crossing, or a hazard sweep that intersects the inflated
      // rectangle while the previous endpoint was outside it (so a
      // crossing caught between samples charges, and continuous overlap
      // or the step that leaves it adds nothing). Carried contact holds
      // only the regions overlapping the new endpoint, so separation
      // re-arms even when a charged sweep ended outside.
      const edge = edgeAt(sim.lateral);
      let charges = 0;
      const endpointContact = edge ? [edge] : [];
      if (edge && !sim.contacting.includes(edge)) charges += 1;
      for (const { id, r } of rects) {
        if (inside(r, sim.distance, sim.lateral)) endpointContact.push(id);
        if (!sim.contacting.includes(id) &&
            sweepHits(r, prevS, prevLat, sim.distance, sim.lateral)) {
          charges += 1;
        }
      }
      if (charges > 0) {
        sim.impacts += charges;
        sim.penalty += 2 * charges;
        sim.speed *= Math.pow(CONTACT_SLOW, charges);
      }
      sim.contacting = endpointContact;

      // Checkpoints and finish (R19/R22): a gate counts passed once the
      // car's distance reaches it, so a single long step across closely
      // spaced gates passes all of them. Reaching the finish (the last
      // gate, at stage.length where distance is clamped) freezes the
      // terminal result — including any penalty charged this same step —
      // and later steps change nothing.
      let passed = 0;
      for (const s of checkpoints) if (sim.distance >= s) passed++;
      sim.checkpointsPassed = passed;
      if (sim.distance >= stage.length) {
        sim.result = {
          time: sim.time,
          penalty: sim.penalty,
          officialTime: sim.time + sim.penalty,
          impacts: sim.impacts,
          medal: medalForTime(sim.time + sim.penalty),
          checkpointsPassed: passed,
          checkpointCount: checkpoints.length,
        };
        sim.state = 'finished';
      }
    },

    pause() {
      if (sim.state === 'driving') sim.state = 'paused';
    },

    resume() {
      if (sim.state === 'paused') sim.state = 'driving';
    },

    restart() {
      sim = initial();
    },
  };

  return race;
}
