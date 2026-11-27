// Shapes and ordering from the AMI streaming export at cc40a1e.
export const stateShapes: Record<string, number[]> = {
  enc_ret_kv: [4, 1, 4, 64, 64],
  enc_ret_scale: [4, 1, 4],
  enc_conv_cache: [4, 1, 15, 256],
  dec_ret_kv: [2, 6, 4, 64, 64],
  dec_ret_scale: [2, 6, 4],
  top_buffer: [1, 19, 256],
};
export interface Value {
  readonly data: ArrayLike<number>;
}
export interface Graph {
  inputNames: readonly string[];
  outputNames: readonly string[];
  inputMetadata?: readonly { shape?: readonly (number | string)[] }[];
  run(inputs: Record<string, Value>): Promise<Record<string, Value>>;
}
export type MakeTensor = (data: Float32Array, shape: number[]) => Value;
export class Tagger {
  private graph: Graph;
  private tensor: MakeTensor;
  private state: Record<string, Value> = {};
  private count = 0;
  constructor(graph: Graph, tensor: MakeTensor) {
    this.graph = graph;
    this.tensor = tensor;
    for (const [name, shape] of Object.entries(stateShapes)) {
      this.state[name] = tensor(
        new Float32Array(shape.reduce((a, b) => a * b)),
        shape,
      );
    }
  }
  async step(frame: Float32Array) {
    const decode = this.count >= 9;
    const pred = await this.graph.run({
      ...this.state,
      frame: this.tensor(frame, [1, 1, 345]),
      ingest: this.tensor(Float32Array.of(1), [1]),
      decode: this.tensor(Float32Array.of(+decode), [1]),
    });
    for (const key of Object.keys(stateShapes))
      this.state[key] = pred[key + "_out"];
    const index = this.count++ - 9;
    if (!decode) return null;
    const logits = pred.full_logits.data;
    if (logits.length !== 6) throw new Error("Unexpected LS-EEND output");
    const slots: number[] = [];
    for (let slot = 1; slot <= 4; slot++) {
      if (!Number.isFinite(logits[slot]))
        throw new Error("Invalid LS-EEND score");
      if (logits[slot] > 0) slots.push(slot);
    }
    // Require a margin on every speaker slot before attaching affect to a person.
    // 0.405 log-odds corresponds to a posterior of 0.60 (or 0.40).
    const eligible =
      slots.length === 1 &&
      [1, 2, 3, 4].every((s) => Math.abs(logits[s]) >= Math.log(1.5));
    return { start: index * 1600, slots, eligible };
  }
}
export async function classify(
  graph: Graph,
  tensor: MakeTensor,
  audio: Float32Array,
) {
  const dims =
    graph.inputMetadata?.[0]?.shape?.length === 1
      ? [audio.length]
      : [1, audio.length];
  const pred = await graph.run({ [graph.inputNames[0]]: tensor(audio, dims) });
  return Array.from(pred[graph.outputNames[0]].data);
}
