/** Camera poses use degrees and kilometres. Azimuth 0 looks north; positive turns the camera east. */
export interface Pose {
  lon: number;
  lat: number;
  distance: number;
  azimuth: number;
  elevation: number;
}

export interface Step {
  id: "basin" | "city" | "river" | "trace" | "refuse" | "check" | "sensor";
  seconds: number;
  /** The camera moves through these poses; `at` is seconds after the step starts. */
  camera: Array<{ at: number; pose: Pose }>;
  evidence: "real" | "simulated" | "checked" | "missing";
  title: string;
  text: string;
  titleJa: string;
  textJa: string;
}

export const EVIDENCE_LABEL: Record<Step["evidence"], [en: string, ja: string]> = {
  real: ["Real map data", "実際の地図データ"],
  simulated: ["Simulated facility", "架空の施設"],
  checked: ["Checked against the official report", "公式報告書と照合"],
  missing: ["No live readings", "リアルタイム測定値なし"],
};

export const STEPS: Step[] = [
  {
    id: "basin",
    seconds: 8,
    camera: [
      { at: 0, pose: { lon: 77.372, lat: 11.1, distance: 62, azimuth: -28, elevation: 38 } },
      { at: 8, pose: { lon: 77.372, lat: 11.1, distance: 54, azimuth: -14, elevation: 36 } },
    ],
    evidence: "real",
    title: "The Noyyal River basin",
    text: "A 3D model of the land around Tiruppur, in South India.",
    titleJa: "ノイヤル川流域",
    textJa: "南インド、ティルプール周辺の3Dモデルです。",
  },
  {
    id: "city",
    seconds: 9,
    camera: [
      { at: 3.6, pose: { lon: 77.345, lat: 11.109, distance: 11.5, azimuth: -18, elevation: 40 } },
      { at: 9, pose: { lon: 77.345, lat: 11.109, distance: 10.5, azimuth: 2, elevation: 36 } },
    ],
    evidence: "real",
    title: "Tiruppur, a textile city",
    text: "The land, the river and the streets come from open map data.",
    titleJa: "繊維の街、ティルプール",
    textJa: "地形、川、道路は公開地図データに基づいています。",
  },
  {
    id: "river",
    seconds: 9,
    camera: [
      { at: 3.6, pose: { lon: 77.31, lat: 11.1, distance: 17, azimuth: -52, elevation: 27 } },
      { at: 9, pose: { lon: 77.37, lat: 11.108, distance: 17, azimuth: -40, elevation: 27 } },
    ],
    evidence: "real",
    title: "The Noyyal River",
    text: "Wastewater from textile dyeing has affected this river.",
    titleJa: "ノイヤル川",
    textJa: "染色工場の排水が、この川に影響を与えてきました。",
  },
  {
    id: "trace",
    seconds: 15,
    camera: [
      { at: 3.2, pose: { lon: 77.397, lat: 11.119, distance: 5.2, azimuth: -20, elevation: 34 } },
      { at: 5.5, pose: { lon: 77.4, lat: 11.119, distance: 5.6, azimuth: -14, elevation: 34 } },
      { at: 13, pose: { lon: 77.468, lat: 11.108, distance: 26, azimuth: -8, elevation: 40 } },
      { at: 15, pose: { lon: 77.468, lat: 11.108, distance: 26, azimuth: -5, elevation: 40 } },
    ],
    evidence: "simulated",
    title: "Close to the river: we draw a route",
    text: "This facility is not real, so we blame no one. The route follows the mapped river downstream.",
    titleJa: "川に近い場合：経路を表示",
    textJa: "この施設は架空のものです。経路は地図上の川を下流へたどります。",
  },
  {
    id: "refuse",
    seconds: 11,
    camera: [
      { at: 3.6, pose: { lon: 77.379, lat: 11.09, distance: 14.5, azimuth: 12, elevation: 50 } },
      { at: 11, pose: { lon: 77.379, lat: 11.09, distance: 14, azimuth: 22, elevation: 48 } },
    ],
    evidence: "simulated",
    title: "Too far from the river: we draw no route",
    text: "Our limit is 2.5 km. Sometimes the best answer is “we do not know”.",
    titleJa: "川から遠い場合：経路を表示しない",
    textJa: "上限は2.5 kmです。「分からない」が最も正しい答えのこともあります。",
  },
  {
    id: "check",
    seconds: 10,
    camera: [
      { at: 3.6, pose: { lon: 77.33, lat: 11.1, distance: 44, azimuth: 8, elevation: 46 } },
      { at: 10, pose: { lon: 77.33, lat: 11.1, distance: 44, azimuth: 14, elevation: 46 } },
    ],
    evidence: "checked",
    title: "We also checked our own data",
    text: "Only 1 of our 33 groundwater records matched the official report. So we replaced them.",
    titleJa: "自分たちのデータも検証",
    textJa: "地下水データ33件のうち、公式報告書と一致したのは1件だけでした。そこで、すべて置き換えました。",
  },
  {
    id: "sensor",
    seconds: 12,
    camera: [
      { at: 4, pose: { lon: 77.4, lat: 11.105, distance: 42, azimuth: -10, elevation: 40 } },
      { at: 12, pose: { lon: 77.4, lat: 11.105, distance: 39, azimuth: 0, elevation: 38 } },
    ],
    evidence: "missing",
    title: "Could your sensor fill this gap?",
    text: "Our model has three monitoring stations, but no live readings.",
    titleJa: "皆さんのセンサーで、この空白を埋められるでしょうか？",
    textJa: "モデルには3つの観測地点がありますが、リアルタイムの測定値はありません。",
  },
];

/** Total running time when the story plays from start to end. */
export const STORY_SECONDS = STEPS.reduce((total, step) => total + step.seconds, 0);
