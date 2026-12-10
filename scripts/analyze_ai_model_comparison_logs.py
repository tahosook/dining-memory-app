#!/usr/bin/env python3
"""Analyze exported AI model comparison JSONL logs from Dining Memory.

Reads one or more JSONL files exported from the Settings screen, deduplicates
records by ID, safely skips malformed lines, and summarizes per-model runtime,
adoption rates, draft survival/edit metrics, and vocabulary gaps.
"""

from __future__ import annotations

import argparse
from collections import Counter
import json
import math
from pathlib import Path
import sys
from typing import Any

SUPPORTED_SCHEMA_VERSION = 1

MODEL_IDS = (
    "cooking_method_9class",
    "universal_dining_23class",
    "personal_dual_dish",
)

SELECTION_OUTCOMES = (
    "adopted_cooking_method_9class",
    "adopted_universal_dining_23class",
    "adopted_personal_dual_dish",
    "explicit_none",
    "implicit_none",
)

MEAL_NAME_STATUSES = (
    "kept_top1",
    "kept_chip",
    "edited",
    "deleted",
    "skipped_manual_exists",
    "manual_only",
    "blank_auto_named",
)

CUISINE_STATUSES = (
    "kept_as_is",
    "edited",
    "deleted",
    "skipped_manual_exists",
    "manual_only",
    "unset",
)

NOTE_DRAFT_STATUSES = (
    "kept_as_is",
    "edited_appended",
    "edited_modified",
    "deleted",
    "skipped_manual_exists",
    "manual_appended_after_skip",
    "rolled_back_on_switch",
    "not_applicable",
)


def compute_percentile(values: list[float], percentile: float) -> float | None:
    """Compute linear-interpolated percentile in [0, 100], returning None when empty."""
    if not values:
        return None
    sorted_vals = sorted(values)
    if len(sorted_vals) == 1:
        return round(sorted_vals[0], 2)
    rank = (percentile / 100.0) * (len(sorted_vals) - 1)
    lower = math.floor(rank)
    upper = math.ceil(rank)
    if lower == upper:
        return round(sorted_vals[int(rank)], 2)
    weight = rank - lower
    interpolated = sorted_vals[lower] * (1.0 - weight) + sorted_vals[upper] * weight
    return round(interpolated, 2)


def safe_rate(numerator: int, denominator: int) -> float | None:
    """Return numerator / denominator rounded to 4 decimals, or None if denominator is 0."""
    if denominator <= 0:
        return None
    return round(numerator / denominator, 4)


def _is_valid_number(value: Any) -> bool:
    return (
        isinstance(value, (int, float))
        and not isinstance(value, bool)
        and not math.isnan(float(value))
    )


def _is_non_empty_str(value: Any) -> bool:
    return isinstance(value, str) and bool(value.strip())


def is_valid_comparison_record(record: Any) -> bool:
    """Validate that a parsed JSON object conforms to the required comparison log schema."""
    if not isinstance(record, dict):
        return False

    schema_version = record.get("schemaVersion")
    if (
        not isinstance(schema_version, int)
        or isinstance(schema_version, bool)
        or schema_version != SUPPORTED_SCHEMA_VERSION
    ):
        return False

    if not _is_non_empty_str(record.get("id")):
        return False
    if not _is_valid_number(record.get("recordedAt")):
        return False
    if not _is_non_empty_str(record.get("mealId")):
        return False
    if not _is_non_empty_str(record.get("captureSource")):
        return False

    predictions = record.get("predictions")
    if not isinstance(predictions, dict):
        return False
    for model_id in MODEL_IDS:
        entry = predictions.get(model_id)
        if not isinstance(entry, dict):
            return False
        if not _is_non_empty_str(entry.get("status")):
            return False
        if not isinstance(entry.get("suggestedMealNames"), list):
            return False

    selection = record.get("selection")
    if not isinstance(selection, dict):
        return False
    outcome = selection.get("outcome")
    if not isinstance(outcome, str) or outcome not in SELECTION_OUTCOMES:
        return False
    adopted_model_id = selection.get("adoptedModelId")
    if outcome.startswith("adopted_"):
        expected_model_id = outcome[len("adopted_") :]
        if adopted_model_id != expected_model_id or adopted_model_id not in MODEL_IDS:
            return False
    elif adopted_model_id is not None:
        return False

    draft_outcomes = record.get("draftOutcomes")
    if not isinstance(draft_outcomes, dict):
        return False

    meal_name = draft_outcomes.get("mealName")
    if (
        not isinstance(meal_name, dict)
        or meal_name.get("status") not in MEAL_NAME_STATUSES
        or not isinstance(meal_name.get("finalValue"), str)
    ):
        return False

    cuisine = draft_outcomes.get("cuisine")
    if not isinstance(cuisine, dict) or cuisine.get("status") not in CUISINE_STATUSES:
        return False

    note_draft = draft_outcomes.get("noteDraft")
    if not isinstance(note_draft, dict) or note_draft.get("status") not in NOTE_DRAFT_STATUSES:
        return False

    return True


def load_jsonl_records(paths: list[Path]) -> tuple[list[dict[str, Any]], dict[str, int]]:
    """Load JSONL files, validating required schema before deduplicating by record id."""
    records: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    stats = {
        "files_read": 0,
        "non_empty_lines": 0,
        "valid_records": 0,
        "duplicate_ids_skipped": 0,
        "malformed_lines": 0,
    }

    for path in paths:
        stats["files_read"] += 1
        with path.open("r", encoding="utf-8") as handle:
            for raw_line in handle:
                line = raw_line.strip()
                if not line:
                    continue
                stats["non_empty_lines"] += 1
                try:
                    parsed = json.loads(line)
                except json.JSONDecodeError:
                    stats["malformed_lines"] += 1
                    continue

                if not is_valid_comparison_record(parsed):
                    stats["malformed_lines"] += 1
                    continue

                record_id = parsed["id"]
                if record_id in seen_ids:
                    stats["duplicate_ids_skipped"] += 1
                    continue

                seen_ids.add(record_id)
                records.append(parsed)
                stats["valid_records"] += 1

    return records, stats


def analyze_records(
    records: list[dict[str, Any]],
    ingest_stats: dict[str, int],
    *,
    top_n: int = 10,
) -> dict[str, Any]:
    """Aggregate adoption, runtime latency, draft retention, and gap metrics."""
    total = len(records)
    capture_sources: Counter[str] = Counter()
    selection_counts: Counter[str] = Counter()
    changes_sum = 0

    model_status_counts: dict[str, Counter[str]] = {model_id: Counter() for model_id in MODEL_IDS}
    model_empty_counts: Counter[str] = Counter()
    model_latencies: dict[str, list[float]] = {model_id: [] for model_id in MODEL_IDS}
    model_adopted_counts: Counter[str] = Counter()
    model_exact_meal_name_counts: Counter[str] = Counter()
    model_exact_note_draft_counts: Counter[str] = Counter()

    meal_name_statuses: Counter[str] = Counter()
    meal_name_similarities: list[float] = []
    meal_name_edited_similarities: list[float] = []

    cuisine_statuses: Counter[str] = Counter()

    note_draft_statuses: Counter[str] = Counter()
    note_draft_similarities: list[float] = []
    note_draft_edited_similarities: list[float] = []

    unadopted_or_edited_final_meals: Counter[str] = Counter()

    for record in records:
        source = record.get("captureSource")
        capture_sources[source if isinstance(source, str) and source else "unknown"] += 1

        selection = record.get("selection") if isinstance(record.get("selection"), dict) else {}
        outcome = selection.get("outcome")
        outcome_key = outcome if isinstance(outcome, str) and outcome else "unknown"
        selection_counts[outcome_key] += 1

        changes_val = selection.get("selectionChangesCount")
        if isinstance(changes_val, (int, float)):
            changes_sum += int(changes_val)

        adopted_model_id = selection.get("adoptedModelId")
        if isinstance(adopted_model_id, str) and adopted_model_id in MODEL_IDS:
            model_adopted_counts[adopted_model_id] += 1

        predictions = record.get("predictions") if isinstance(record.get("predictions"), dict) else {}
        for model_id in MODEL_IDS:
            entry = predictions.get(model_id)
            if not isinstance(entry, dict):
                model_status_counts[model_id]["missing"] += 1
                continue
            status = entry.get("status")
            status_key = status if isinstance(status, str) and status else "unknown"
            model_status_counts[model_id][status_key] += 1
            suggested_names = entry.get("suggestedMealNames")
            has_any_suggestion = bool(
                (isinstance(suggested_names, list) and len(suggested_names) > 0)
                or entry.get("suggestedCuisineType")
                or entry.get("suggestedNoteDraft")
            )
            if status_key == "empty" or (status_key == "success" and not has_any_suggestion):
                model_empty_counts[model_id] += 1
            latency = entry.get("latencyMs")
            if isinstance(latency, (int, float)) and not math.isnan(float(latency)):
                model_latencies[model_id].append(float(latency))

        draft_outcomes = (
            record.get("draftOutcomes") if isinstance(record.get("draftOutcomes"), dict) else {}
        )
        meal_name = (
            draft_outcomes.get("mealName")
            if isinstance(draft_outcomes.get("mealName"), dict)
            else {}
        )
        cuisine = (
            draft_outcomes.get("cuisine") if isinstance(draft_outcomes.get("cuisine"), dict) else {}
        )
        note_draft = (
            draft_outcomes.get("noteDraft")
            if isinstance(draft_outcomes.get("noteDraft"), dict)
            else {}
        )

        mn_status = meal_name.get("status")
        mn_status_key = mn_status if isinstance(mn_status, str) and mn_status else "unknown"
        meal_name_statuses[mn_status_key] += 1

        mn_sim = meal_name.get("similarity")
        if isinstance(mn_sim, (int, float)):
            meal_name_similarities.append(float(mn_sim))
            if mn_status_key == "edited":
                meal_name_edited_similarities.append(float(mn_sim))

        if isinstance(adopted_model_id, str) and adopted_model_id in MODEL_IDS:
            if mn_status_key in ("kept_top1", "kept_chip"):
                model_exact_meal_name_counts[adopted_model_id] += 1

        c_status = cuisine.get("status")
        c_status_key = c_status if isinstance(c_status, str) and c_status else "unknown"
        cuisine_statuses[c_status_key] += 1

        nd_status = note_draft.get("status")
        nd_status_key = nd_status if isinstance(nd_status, str) and nd_status else "unknown"
        note_draft_statuses[nd_status_key] += 1

        nd_sim = note_draft.get("similarity")
        if isinstance(nd_sim, (int, float)):
            note_draft_similarities.append(float(nd_sim))
            if nd_status_key in ("edited_appended", "edited_modified"):
                note_draft_edited_similarities.append(float(nd_sim))

        if (
            isinstance(adopted_model_id, str)
            and adopted_model_id in MODEL_IDS
            and nd_status_key == "kept_as_is"
        ):
            model_exact_note_draft_counts[adopted_model_id] += 1

        final_meal_value = meal_name.get("finalValue")
        if isinstance(final_meal_value, str):
            trimmed_final = final_meal_value.strip()
            if trimmed_final and (
                outcome_key in ("explicit_none", "implicit_none")
                or mn_status_key in ("edited", "manual_only", "skipped_manual_exists")
            ):
                unadopted_or_edited_final_meals[trimmed_final] += 1

    adopted_total = sum(
        selection_counts[f"adopted_{model_id}"] for model_id in MODEL_IDS
    )
    explicit_none_count = selection_counts["explicit_none"]
    implicit_none_count = selection_counts["implicit_none"]

    per_model: dict[str, Any] = {}
    for model_id in MODEL_IDS:
        status_counter = model_status_counts[model_id]
        latencies = model_latencies[model_id]
        adopted_count = model_adopted_counts[model_id]
        exact_mn = model_exact_meal_name_counts[model_id]
        exact_nd = model_exact_note_draft_counts[model_id]
        per_model[model_id] = {
            "status_counts": dict(status_counter),
            "success_rate": safe_rate(status_counter.get("success", 0), total),
            "empty_rate": safe_rate(model_empty_counts.get(model_id, 0), total),
            "latency_ms": {
                "count": len(latencies),
                "mean": round(sum(latencies) / len(latencies), 2) if latencies else None,
                "p50": compute_percentile(latencies, 50),
                "p95": compute_percentile(latencies, 95),
            },
            "adopted_count": adopted_count,
            "adopted_rate": safe_rate(adopted_count, total),
            "meal_name_exact_kept_count": exact_mn,
            "meal_name_exact_kept_rate_among_adopted": safe_rate(exact_mn, adopted_count),
            "note_draft_kept_as_is_count": exact_nd,
            "note_draft_kept_as_is_rate_among_adopted": safe_rate(exact_nd, adopted_count),
        }

    return {
        "ingest": ingest_stats,
        "total_records": total,
        "by_capture_source": {
            key: {"count": count, "rate": safe_rate(count, total)}
            for key, count in sorted(capture_sources.items())
        },
        "selection_summary": {
            "adopted_total": {
                "count": adopted_total,
                "rate": safe_rate(adopted_total, total),
            },
            "explicit_none": {
                "count": explicit_none_count,
                "rate": safe_rate(explicit_none_count, total),
            },
            "implicit_none": {
                "count": implicit_none_count,
                "rate": safe_rate(implicit_none_count, total),
            },
            "none_total": {
                "count": explicit_none_count + implicit_none_count,
                "rate": safe_rate(explicit_none_count + implicit_none_count, total),
            },
            "mean_selection_changes": round(changes_sum / total, 2) if total > 0 else None,
            "by_outcome": {
                key: {
                    "count": selection_counts.get(key, 0),
                    "rate": safe_rate(selection_counts.get(key, 0), total),
                }
                for key in sorted(set(SELECTION_OUTCOMES) | set(selection_counts.keys()))
            },
        },
        "per_model": per_model,
        "draft_outcomes": {
            "mealName": {
                "statuses": {
                    key: {
                        "count": meal_name_statuses.get(key, 0),
                        "rate": safe_rate(meal_name_statuses.get(key, 0), total),
                    }
                    for key in sorted(set(MEAL_NAME_STATUSES) | set(meal_name_statuses.keys()))
                    if meal_name_statuses.get(key, 0) > 0 or key in MEAL_NAME_STATUSES
                },
                "mean_similarity": (
                    round(sum(meal_name_similarities) / len(meal_name_similarities), 4)
                    if meal_name_similarities
                    else None
                ),
                "edited_mean_similarity": (
                    round(
                        sum(meal_name_edited_similarities) / len(meal_name_edited_similarities),
                        4,
                    )
                    if meal_name_edited_similarities
                    else None
                ),
            },
            "cuisine": {
                "statuses": {
                    key: {
                        "count": cuisine_statuses.get(key, 0),
                        "rate": safe_rate(cuisine_statuses.get(key, 0), total),
                    }
                    for key in sorted(set(CUISINE_STATUSES) | set(cuisine_statuses.keys()))
                    if cuisine_statuses.get(key, 0) > 0 or key in CUISINE_STATUSES
                },
            },
            "noteDraft": {
                "statuses": {
                    key: {
                        "count": note_draft_statuses.get(key, 0),
                        "rate": safe_rate(note_draft_statuses.get(key, 0), total),
                    }
                    for key in sorted(set(NOTE_DRAFT_STATUSES) | set(note_draft_statuses.keys()))
                    if note_draft_statuses.get(key, 0) > 0 or key in NOTE_DRAFT_STATUSES
                },
                "mean_similarity": (
                    round(sum(note_draft_similarities) / len(note_draft_similarities), 4)
                    if note_draft_similarities
                    else None
                ),
                "edited_mean_similarity": (
                    round(
                        sum(note_draft_edited_similarities) / len(note_draft_edited_similarities),
                        4,
                    )
                    if note_draft_edited_similarities
                    else None
                ),
            },
        },
        "top_unadopted_or_edited_final_meal_names": [
            {"value": value, "count": count}
            for value, count in unadopted_or_edited_final_meals.most_common(top_n)
        ],
    }


def _fmt_pct(rate: float | None) -> str:
    if rate is None:
        return "-"
    return f"{rate * 100:.1f}%"


def _fmt_num(val: float | None, suffix: str = "") -> str:
    if val is None:
        return "-"
    return f"{val}{suffix}"


def format_markdown_report(report: dict[str, Any]) -> str:
    """Format analysis results as a concise Markdown report."""
    ingest = report["ingest"]
    total = report["total_records"]
    selection = report["selection_summary"]

    lines: list[str] = [
        "# AIモデル比較ログ分析レポート",
        "",
        "## 1. 読み込み概要",
        f"- 対象ファイル数: {ingest['files_read']}",
        f"- 有効レコード数（重複排除後）: {total}",
        f"- 重複IDスキップ数: {ingest['duplicate_ids_skipped']}",
        f"- 不正行スキップ数: {ingest['malformed_lines']}",
        f"- 平均選択変更回数: {_fmt_num(selection['mean_selection_changes'])}",
        "",
        "## 2. 選択結果サマリー",
        "| 区分 | 件数 | 割合 |",
        "|---|---:|---:|",
        f"| いずれかを採用 (合計) | {selection['adopted_total']['count']} | {_fmt_pct(selection['adopted_total']['rate'])} |",
        f"| どれも選ばない (`explicit_none`) | {selection['explicit_none']['count']} | {_fmt_pct(selection['explicit_none']['rate'])} |",
        f"| 未選択のまま保存 (`implicit_none`) | {selection['implicit_none']['count']} | {_fmt_pct(selection['implicit_none']['rate'])} |",
        "",
        "## 3. モデル別成績",
        "| モデル | 採用数 (率) | success率 | empty率 | p50 / p95 (ms) | 料理名そのまま維持率 (採用内) | noteDraft維持率 (採用内) |",
        "|---|---:|---:|---:|---:|---:|---:|",
    ]

    for model_id in MODEL_IDS:
        m = report["per_model"][model_id]
        lat = m["latency_ms"]
        lat_text = (
            f"{_fmt_num(lat['p50'])} / {_fmt_num(lat['p95'])}"
            if lat["p50"] is not None
            else "-"
        )
        lines.append(
            f"| `{model_id}` | {m['adopted_count']} ({_fmt_pct(m['adopted_rate'])}) | "
            f"{_fmt_pct(m['success_rate'])} | {_fmt_pct(m['empty_rate'])} | "
            f"{lat_text} | {_fmt_pct(m['meal_name_exact_kept_rate_among_adopted'])} | "
            f"{_fmt_pct(m['note_draft_kept_as_is_rate_among_adopted'])} |"
        )

    mn = report["draft_outcomes"]["mealName"]
    cu = report["draft_outcomes"]["cuisine"]
    nd = report["draft_outcomes"]["noteDraft"]

    lines.extend(
        [
            "",
            "## 4. 下書きの最終記録への残存・編集内訳",
            f"### 料理名 (`mealName`, 平均類似度: {_fmt_num(mn['mean_similarity'])}, 編集時平均: {_fmt_num(mn['edited_mean_similarity'])})",
            "| ステータス | 件数 | 割合 |",
            "|---|---:|---:|",
        ]
    )
    for status, entry in mn["statuses"].items():
        lines.append(f"| `{status}` | {entry['count']} | {_fmt_pct(entry['rate'])} |")

    lines.extend(
        [
            "",
            "### 料理ジャンル (`cuisine`)",
            "| ステータス | 件数 | 割合 |",
            "|---|---:|---:|",
        ]
    )
    for status, entry in cu["statuses"].items():
        lines.append(f"| `{status}` | {entry['count']} | {_fmt_pct(entry['rate'])} |")

    lines.extend(
        [
            "",
            f"### メモ下書き (`noteDraft`, 平均類似度: {_fmt_num(nd['mean_similarity'])}, 編集時平均: {_fmt_num(nd['edited_mean_similarity'])})",
            "| ステータス | 件数 | 割合 |",
            "|---|---:|---:|",
        ]
    )
    for status, entry in nd["statuses"].items():
        lines.append(f"| `{status}` | {entry['count']} | {_fmt_pct(entry['rate'])} |")

    top_gaps = report["top_unadopted_or_edited_final_meal_names"]
    lines.extend(
        [
            "",
            "## 5. 未採用・編集で入力された最終料理名（上位）",
        ]
    )
    if not top_gaps:
        lines.append("- 該当なし")
    else:
        for item in top_gaps:
            lines.append(f"- {item['value']}: {item['count']}件")

    return "\n".join(lines) + "\n"


def parse_args(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Aggregate and analyze Dining Memory AI model comparison JSONL logs."
    )
    parser.add_argument(
        "jsonl_files",
        nargs="+",
        type=Path,
        help="Path(s) to exported dining-memory-ai-comparison-*.jsonl file(s).",
    )
    parser.add_argument(
        "--format",
        choices=("markdown", "json"),
        default="markdown",
        help="Output format (default: markdown).",
    )
    parser.add_argument(
        "--top-n",
        type=int,
        default=10,
        help="Maximum number of unadopted/edited final meal names to list (default: 10).",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(sys.argv[1:] if argv is None else argv)
    for path in args.jsonl_files:
        if not path.is_file():
            print(f"Error: JSONL file not found: {path}", file=sys.stderr)
            return 1

    records, ingest_stats = load_jsonl_records(args.jsonl_files)
    report = analyze_records(records, ingest_stats, top_n=max(1, args.top_n))

    if args.format == "json":
        print(json.dumps(report, ensure_ascii=False, indent=2))
    else:
        print(format_markdown_report(report), end="")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
