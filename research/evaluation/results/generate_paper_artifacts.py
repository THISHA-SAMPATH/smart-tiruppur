"""
Master Journal Paper Artifacts Generator for Smart Tiruppur Environmental Intelligence.
Generates publication-ready Markdown and JSON summary tables for:
- Baseline Model Comparisons
- Feature Subset Ablation Studies
- Missing-Data & Sensor-Failure Robustness Analysis
- Spatial & Temporal Validation Metrics
"""

import json
from pathlib import Path

INPUTS = {
    "baseline_comparison_results.json": "baseline_comparison",
    "ablation_study_results.json": "ablation_experiments",
    "robustness_test_results.json": "missing_data_robustness",
}


def cell(metrics, key):
    """Format one metric as mean ± standard deviation across folds."""
    value = metrics[key]
    return f"{value['mean']:.3f} ± {value['std']:.3f}"


def load_results(results_dir):
    """Load every result file, refusing to build tables from missing or incomplete results."""
    loaded = {}
    for filename, key in INPUTS.items():
        path = results_dir / filename
        if not path.exists():
            raise SystemExit(
                f"Missing {path}. Run the baseline, ablation and robustness scripts on the "
                "observed dataset first; tables are never generated without results."
            )
        loaded[filename] = json.loads(path.read_text(encoding="utf-8"))
        if not loaded[filename].get(key):
            raise SystemExit(f"{path} has no '{key}' results.")
    return loaded


def generate_paper_artifacts():
    results_dir = Path(__file__).parent
    loaded = load_results(results_dir)
    baseline = loaded["baseline_comparison_results.json"]
    baseline_data = baseline["baseline_comparison"]
    ablation_data = loaded["ablation_study_results.json"]["ablation_experiments"]
    robustness = loaded["robustness_test_results.json"]
    missing_data = robustness["missing_data_robustness"]
    sensor_failure = robustness.get("sensor_failure_robustness", {})
    dataset = baseline.get("dataset", {})

    md_content = []
    md_content.append("# Smart Tiruppur Environmental Intelligence — Evaluation Results\n")
    md_content.append(f"**Dataset rows:** {dataset.get('rows', 'not recorded')}  \n")
    md_content.append(f"**Dataset period:** {dataset.get('period', 'not recorded')}  \n\n")

    md_content.append("## Table 1: Comparative Model Evaluation\n")
    md_content.append("| Model Approach | MAE ↓ | RMSE ↓ | R² ↑ | Accuracy ↑ | Precision ↑ | Recall ↑ | F1 Score ↑ | ROC-AUC ↑ |")
    md_content.append("| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |")
    for model, m in baseline_data.items():
        md_content.append(
            f"| **{model}** | {cell(m, 'MAE')} | {cell(m, 'RMSE')} | {cell(m, 'R2')} | "
            f"{cell(m, 'Accuracy')} | {cell(m, 'Precision')} | {cell(m, 'Recall')} | "
            f"{cell(m, 'F1')} | {cell(m, 'ROC_AUC')} |"
        )
    md_content.append("\n---\n")

    md_content.append("## Table 2: Feature Subset Ablation Study\n")
    md_content.append("| Ablated Feature Group | MAE ↓ | RMSE ↓ | R² ↑ | Accuracy ↑ | F1 Score ↑ |")
    md_content.append("| :--- | :---: | :---: | :---: | :---: | :---: |")
    for ab, m in ablation_data.items():
        md_content.append(
            f"| **{ab}** | {cell(m, 'MAE')} | {cell(m, 'RMSE')} | {cell(m, 'R2')} | "
            f"{cell(m, 'Accuracy')} | {cell(m, 'F1')} |"
        )
    md_content.append("\n---\n")

    md_content.append("## Table 3: Missing-Data & Sensor Failure Robustness\n")
    md_content.append("### A. Missing Data Resilience (10%, 25%, 50% Thresholds)\n")
    md_content.append("| Missing Data Condition | MAE ↓ | RMSE ↓ | Accuracy ↑ | F1 Score ↑ |")
    md_content.append("| :--- | :---: | :---: | :---: | :---: |")
    for cond, m in missing_data.items():
        md_content.append(f"| **{cond}** | {cell(m, 'MAE')} | {cell(m, 'RMSE')} | {cell(m, 'Accuracy')} | {cell(m, 'F1')} |")

    md_content.append("\n### B. Partial Sensor Hardware Outage Resilience\n")
    md_content.append("| Sensor Outage Scenario | MAE ↓ | RMSE ↓ | Accuracy ↑ | F1 Score ↑ |")
    md_content.append("| :--- | :---: | :---: | :---: | :---: |")
    for cond, m in sensor_failure.items():
        md_content.append(f"| **{cond}** | {cell(m, 'MAE')} | {cell(m, 'RMSE')} | {cell(m, 'Accuracy')} | {cell(m, 'F1')} |")

    out_md_path = results_dir / "paper_results_summary.md"
    with open(out_md_path, "w", encoding="utf-8") as f:
        f.write("\n".join(md_content))

    print(f"[OK] Journal evaluation summary generated successfully at {out_md_path}")

if __name__ == "__main__":
    generate_paper_artifacts()
