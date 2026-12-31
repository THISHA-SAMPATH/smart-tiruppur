"use client";

import dynamic from "next/dynamic";
import { useState } from "react";
import { EXAMPLE_NATURAL_VARIATION_EC, mixDownstream } from "@/lib/simulation/river-mixing";
import { simulatedEnforcementAction } from "@/lib/simulated-enforcement";

const GisRiverPhysicsMap = dynamic(() => import("@/components/GisRiverPhysicsMap"), {
  ssr: false,
  loading: () => <p className="river-sim-loading">Loading the map…</p>,
});

const NAMES = ["A", "B", "C"] as const;
const START = { riverFlowM3s: 3.5, riverEc: 1400, effluentFlowM3d: 380, effluentEc: 8500 };

type Values = typeof START;

const SLIDERS: Array<{ key: keyof Values; label: string; unit: string; min: number; max: number; step: number }> = [
  { key: "riverFlowM3s", label: "River flow", unit: "m³/s", min: 0.5, max: 80, step: 0.5 },
  { key: "riverEc", label: "Salt already in the river", unit: "µS/cm", min: 200, max: 4000, step: 50 },
  { key: "effluentFlowM3d", label: "Waste from each factory", unit: "m³/day", min: 0, max: 5000, step: 20 },
  { key: "effluentEc", label: "Salt in the waste", unit: "µS/cm", min: 1500, max: 14000, step: 250 },
];

const PRESETS: Array<{ name: string; values: Partial<Values>; releasing: boolean[] }> = [
  { name: "No waste", values: {}, releasing: [false, false, false] },
  { name: "One factory", values: {}, releasing: [false, true, false] },
  { name: "Three factories", values: {}, releasing: [true, true, true] },
  { name: "Very dry river", values: { riverFlowM3s: 0.5 }, releasing: [true, true, true] },
  { name: "Monsoon river", values: { riverFlowM3s: 65 }, releasing: [true, true, true] },
];

const show = (value: number) => Math.round(value).toLocaleString("en-US");
const showChange = (value: number) =>
  `${value > 0 ? "+" : value < 0 ? "−" : ""}${Math.abs(value) >= 100 ? show(Math.abs(value)) : Math.abs(value).toFixed(1)}`;

function SaltProfile({ start, after }: { start: number; after: number[] }) {
  const values = [start, ...after];
  const low = Math.min(...values, start - EXAMPLE_NATURAL_VARIATION_EC);
  const high = Math.max(...values, start + EXAMPLE_NATURAL_VARIATION_EC);
  const pad = (high - low) * 0.15;
  const y = (value: number) => 190 - ((value - low + pad) / (high - low + 2 * pad)) * 170;
  const edges = [70, 210, 350, 490, 630];
  const path = values.map((value, i) => `${i ? "L" : "M"}${edges[i]} ${y(value)}H${edges[i + 1]}`).join("");
  return (
    <svg viewBox="0 0 640 235" role="img" aria-label={`Salt along the river: ${values.map(show).join(", then ")} µS/cm`}>
      <rect
        x="70" width="560" y={y(start + EXAMPLE_NATURAL_VARIATION_EC)} fill="#c9d9e6"
        height={y(start - EXAMPLE_NATURAL_VARIATION_EC) - y(start + EXAMPLE_NATURAL_VARIATION_EC)}
      />
      {[start - EXAMPLE_NATURAL_VARIATION_EC, high].map((value) => (
        <text key={value} x="62" y={y(value) + 5} textAnchor="end">{show(value)}</text>
      ))}
      {NAMES.map((name, i) => (
        <g key={name}>
          <line x1={edges[i + 1]} x2={edges[i + 1]} y1="12" y2="196" stroke="#8495a5" strokeDasharray="4 4" />
          <text x={edges[i + 1]} y="216" textAnchor="middle">factory {name}</text>
        </g>
      ))}
      <path d={path} fill="none" stroke="#0b4f7d" strokeWidth="4" />
      <text x="70" y="232">upstream</text>
      <text x="630" y="232" textAnchor="end">downstream →</text>
    </svg>
  );
}

export default function VisualRiverCanvasSimulator() {
  const [values, setValues] = useState<Values>(START);
  const [releasing, setReleasing] = useState([false, true, false]);
  const [issued, setIssued] = useState(false);
  const [log, setLog] = useState<string[]>([]);

  const after = mixDownstream({ ...values, releasing });
  const downstream = after[after.length - 1];
  const change = downstream - values.riverEc;
  const hidden = Math.abs(change) <= EXAMPLE_NATURAL_VARIATION_EC;
  const addLog = (message: string) => setLog((previous) => [message, ...previous].slice(0, 6));

  const toggle = (index: number) => {
    setReleasing((previous) => previous.map((on, i) => (i === index ? !on : on)));
    addLog(`Demo factory ${NAMES[index]}: ${releasing[index] ? "waste stopped" : "waste started"}.`);
  };

  return (
    <div className="workspace-page river-sim">
      <header className="workspace-header">
        <div>
          <p className="eyebrow">SIMULATION · EXAMPLE NUMBERS</p>
          <h1>River mixing simulator</h1>
          <p>
            Release waste from demo factories and see how much the salt in the river changes. The river line is real map
            data. The factories, flows and salt levels are not real.
          </p>
        </div>
      </header>

      <div className="river-sim-presets" role="group" aria-label="Examples">
        {PRESETS.map((preset) => (
          <button
            key={preset.name}
            type="button"
            onClick={() => {
              setValues({ ...START, ...preset.values });
              setReleasing(preset.releasing);
              addLog(`Example: ${preset.name}.`);
            }}
          >
            {preset.name}
          </button>
        ))}
      </div>

      <div className="river-sim-grid">
        <div className="river-sim-map">
          <GisRiverPhysicsMap releasing={releasing} onToggle={toggle} upstreamEc={values.riverEc} downstreamEc={downstream} />
        </div>

        <section className="river-sim-controls" aria-label="Controls">
          <fieldset>
            <legend>Which factories release waste?</legend>
            {NAMES.map((name, i) => (
              <label key={name}>
                <input type="checkbox" checked={releasing[i]} onChange={() => toggle(i)} /> Demo factory {name}
              </label>
            ))}
          </fieldset>
          {SLIDERS.map(({ key, label, unit, min, max, step }) => (
            <label key={key} className="river-sim-slider">
              <span>{label}</span>
              <strong>{values[key].toLocaleString("en-US")} {unit}</strong>
              <input
                type="range" min={min} max={max} step={step} value={values[key]}
                onChange={(event) => setValues((previous) => ({ ...previous, [key]: Number(event.target.value) }))}
              />
            </label>
          ))}
        </section>

        <section className="river-sim-result" aria-label="Result">
          <h2>SIMULATED STATION READINGS</h2>
          <p className="river-sim-note">NOT OFFICIAL TNPCB OBSERVATIONS</p>
          <dl>
            <div><dt>Upstream</dt><dd>{show(values.riverEc)} <small>µS/cm</small></dd></div>
            <div><dt>Downstream</dt><dd>{show(downstream)} <small>µS/cm</small></dd></div>
            <div><dt>Change</dt><dd className="change">{showChange(change)} <small>µS/cm</small></dd></div>
          </dl>
          <p aria-live="polite">
            {change === 0
              ? "The waste does not change the salt level."
              : hidden
                ? `This change is no bigger than the river's own ups and downs (example: ±${EXAMPLE_NATURAL_VARIATION_EC} µS/cm), so one salt reading could miss it.`
                : `This change is bigger than the river's own ups and downs (example: ±${EXAMPLE_NATURAL_VARIATION_EC} µS/cm), so a salt meter could notice it. It would not show which factory caused it.`}
          </p>
        </section>

        <section className="river-sim-profile">
          <h2>Salt along the river</h2>
          <SaltProfile start={values.riverEc} after={after} />
          <p className="river-sim-note">µS/cm. The shaded band is the example range of normal ups and downs. Distances are not to scale.</p>
        </section>
      </div>

      <details className="river-sim-method">
        <summary>How it is calculated</summary>
        <p><code>Salt after mixing = (river flow × river salt + waste flow × waste salt) ÷ (river flow + waste flow)</code></p>
        <p>
          This is repeated at each factory, going downstream. It assumes the waste mixes completely with the river. It
          leaves out travel time, spreading, salt build-up behind the dam, other streams and evaporation. Conductivity is
          used as a stand-in for salt.
        </p>
      </details>

      <details className="river-sim-method">
        <summary>Practice a regulator&rsquo;s response</summary>
        <p>For practice only. No notice is sent to anyone, and the result is not evidence against any factory.</p>
        <button
          type="button"
          onClick={() => {
            const action = simulatedEnforcementAction(true);
            setIssued(true);
            addLog(action.logMessage);
          }}
        >
          {simulatedEnforcementAction(issued).buttonLabel}
        </button>
        <h3>SIMULATION ACTIVITY LOG</h3>
        {log.length ? <ul>{log.map((entry, i) => <li key={`${log.length - i}-${entry}`}>{entry}</li>)}</ul> : <p>Nothing yet.</p>}
      </details>
    </div>
  );
}
