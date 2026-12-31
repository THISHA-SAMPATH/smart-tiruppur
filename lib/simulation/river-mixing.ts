/**
 * Steady, fully mixed salt balance for the public river simulator.
 *
 * Each factory adds its flow and salt to the river, and the river is assumed to be completely mixed
 * below it. There is no travel time, dispersion, reservoir build-up, settling or reaction.
 */

const SECONDS_PER_DAY = 86_400;

/** Example size of the river's own changes (µS/cm). It is not a Noyyal measurement. */
export const EXAMPLE_NATURAL_VARIATION_EC = 25;

export interface MixingInputs {
  riverFlowM3s: number;
  riverEc: number;
  /** Flow from each factory, in m³ per day. */
  effluentFlowM3d: number;
  effluentEc: number;
  /** Factories in downstream order. */
  releasing: readonly boolean[];
}

/** River conductivity after each factory, in downstream order. */
export function mixDownstream(inputs: MixingInputs): number[] {
  const factoryFlow = Math.max(0, inputs.effluentFlowM3d) / SECONDS_PER_DAY;
  let flow = Math.max(0, inputs.riverFlowM3s);
  let ec = inputs.riverEc;
  return inputs.releasing.map((on) => {
    if (on && factoryFlow > 0) {
      ec = (flow * ec + factoryFlow * inputs.effluentEc) / (flow + factoryFlow);
      flow += factoryFlow;
    }
    return ec;
  });
}
