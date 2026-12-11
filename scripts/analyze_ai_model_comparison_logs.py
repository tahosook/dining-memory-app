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

CAPTURE_SOURCES = ("camera", "library", "edit")

RECORD_ORIGINS = (
    "capture_only",
    "capture_overwritten_by_edit",
    "edit_only_no_capture_log",
)

ORIGIN_FILTERS = ("all", "capture", "overwritten", "edit_only")

LOCAL_MODEL_IDS = (
    "cooking_method_9class",
    "universal_dining_23class",
    "personal_dual_dish",
)

GEMINI_MODEL_ID = "gemini_flash_lite"

MODEL_IDS = (*LOCAL_MODEL_IDS, GEMINI_MODEL_ID)

SELECTION_OUTCOMES = (
    "adopted_cooking_method_9class",
    "adopted_universal_dining_23class",
    "adopted_personal_dual_dish",
    "adopted_gemini_flash_lite",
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


def _is_valid_prediction_entry(entry: Any) -> bool:
    if not isinstance(entry, dict):
        return False
    if not _is_non_empty_str(entry.get("status")):
        return False
    if not isinstance(entry.get("suggestedMealNames"), list):
        return False
    return True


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
    capture_source = record.get("captureSource")
    if not isinstance(capture_source, str) or capture_source not in CAPTURE_SOURCES:
        return False

    if "recordOrigin" in record:
        record_origin = record.get("recordOrigin")
        if not isinstance(record_origin, str) or record_origin not in RECORD_ORIGINS:
            return False
    if "editedAfterCapture" in record:
        if not isinstance(record.get("editedAfterCapture"), bool):
            return False
    if "editedAt" in record:
        edited_at = record.get("editedAt")
        if edited_at is not None and not _is_valid_number(edited_at):
            return False
    if "editCount" in record:
        edit_count = record.get("editCount")
        if (
            not isinstance(edit_count, int)
            or isinstance(edit_count, bool)
            or edit_count < 0
        ):
            return False
    if "initialSelectionOutcome" in record:
        init_outcome = record.get("initialSelectionOutcome")
        if init_outcome is not None and (
            not isinstance(init_outcome, str) or init_outcome not in SELECTION_OUTCOMES
        ):
            return False

    predictions = record.get("predictions")
    if not isinstance(predictions, dict):
        return False
    for model_id in LOCAL_MODEL_IDS:
        if not _is_valid_prediction_entry(predictions.get(model_id)):
            return False
    if GEMINI_MODEL_ID in predictions:
        if not _is_valid_prediction_entry(predictions.get(GEMINI_MODEL_ID)):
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
        if adopted_model_id == GEMINI_MODEL_ID and GEMINI_MODEL_ID not in predictions:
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


def get_record_origin(record: dict[str, Any]) -> str:
    """Resolve record origin with backward compatibility for legacy v1 logs."""
    record_origin = record.get("recordOrigin")
    if isinstance(record_origin, str) and record_origin in RECORD_ORIGINS:
        return record_origin
    if record.get("captureSource") == "edit":
        return "edit_only_no_capture_log"
    if record.get("editedAfterCapture") is True:
        return "capture_overwritten_by_edit"
    return "capture_only"


def _record_freshness_key(record: dict[str, Any]) -> tuple[float, int, int]:
    edited_at = record.get("editedAt")
    recorded_at = record.get("recordedAt")
    effective_ts = float(edited_at) if _is_valid_number(edited_at) else float(recorded_at)
    edit_count = record.get("editCount")
    edit_count_num = (
        edit_count
        if isinstance(edit_count, int) and not isinstance(edit_count, bool)
        else 0
    )
    edited_flag = 1 if record.get("editedAfterCapture") is True else 0
    return (effective_ts, edit_count_num, edited_flag)


def filter_records_by_origin(
    records: list[dict[str, Any]],
    origin_filter: str = "all",
) -> list[dict[str, Any]]:
    """Filter deduplicated records by origin slice."""
    if origin_filter == "all":
        return list(records)
    if origin_filter == "capture":
        return [
            r
            for r in records
            if get_record_origin(r) in ("capture_only", "capture_overwritten_by_edit")
        ]
    if origin_filter == "overwritten":
        return [r for r in records if get_record_origin(r) == "capture_overwritten_by_edit"]
    if origin_filter == "edit_only":
        return [r for r in records if get_record_origin(r) == "edit_only_no_capture_log"]
    raise ValueError(f"Unsupported origin_filter: {origin_filter}")


def load_jsonl_records(paths: list[Path]) -> tuple[list[dict[str, Any]], dict[str, int]]:
    """Load JSONL files, validating required schema and merging overwrites by mealId."""
    by_meal_id: dict[str, dict[str, Any]] = {}
    stats = {
        "files_read": 0,
        "non_empty_lines": 0,
        "valid_records": 0,
        "duplicate_ids_skipped": 0,
        "meal_id_overwrites_merged": 0,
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

                meal_id = parsed["mealId"]
                existing = by_meal_id.get(meal_id)
                if existing is None:
                    by_meal_id[meal_id] = parsed
                    continue

                incoming_key = _record_freshness_key(parsed)
                existing_key = _record_freshness_key(existing)
                if parsed["id"] == existing["id"] and incoming_key == existing_key:
                    stats["duplicate_ids_skipped"] += 1
                    continue

                stats["meal_id_overwrites_merged"] += 1
                if incoming_key > existing_key:
                    by_meal_id[meal_id] = parsed

    records = list(by_meal_id.values())
    stats["valid_records"] = len(records)
    return records, stats


def analyze_records(
    records: list[dict[str, Any]],
    ingest_stats: dict[str, int],
    *,
    top_n: int = 10,
    origin_filter: str = "all",
) -> dict[str, Any]:
    """Aggregate adoption, runtime latency, draft retention, origin breakdown, and gap metrics."""
    filtered_records = filter_records_by_origin(records, origin_filter)
    total = len(filtered_records)
    capture_sources: Counter[str] = Counter()
    origin_counts: Counter[str] = Counter()
    origin_adopted_counts: Counter[str] = Counter()
    transition_counts: Counter[tuple[str, str]] = Counter()
    changed_selection_count = 0
    selection_counts: Counter[str] = Counter()
    changes_sum = 0

    model_present_counts: Counter[str] = Counter()
    model_status_counts: dict[str, Counter[str]] = {model_id: Counter() for model_id in MODEL_IDS}
    model_empty_counts: Counter[str] = Counter()
    model_latencies: dict[str, list[float]] = {model_id: [] for model_id in MODEL_IDS}
    model_adopted_counts: Counter[str] = Counter()
    model_exact_meal_name_counts: Counter[str] = Counter()
    model_exact_note_draft_counts: Counter[str] = Counter()
    model_final_name_eval_counts: Counter[str] = Counter()
    model_final_name_top1_matches: Counter[str] = Counter()
    model_final_name_top3_matches: Counter[str] = Counter()
    model_final_cuisine_eval_counts: Counter[str] = Counter()
    model_final_cuisine_matches: Counter[str] = Counter()

    meal_name_statuses: Counter[str] = Counter()
    meal_name_similarities: list[float] = []
    meal_name_edited_similarities: list[float] = []

    cuisine_statuses: Counter[str] = Counter()

    note_draft_statuses: Counter[str] = Counter()
    note_draft_similarities: list[float] = []
    note_draft_edited_similarities: list[float] = []

    unadopted_or_edited_final_meals: Counter[str] = Counter()
    gemini_preferred_over_local: Counter[str] = Counter()
    gemini_edited_gaps: Counter[tuple[str, str]] = Counter()

    for record in filtered_records:
        source = record.get("captureSource")
        capture_sources[source if isinstance(source, str) and source else "unknown"] += 1

        record_origin = get_record_origin(record)
        origin_counts[record_origin] += 1

        selection = record.get("selection") if isinstance(record.get("selection"), dict) else {}
        outcome = selection.get("outcome")
        outcome_key = outcome if isinstance(outcome, str) and outcome else "unknown"
        selection_counts[outcome_key] += 1

        if outcome_key.startswith("adopted_"):
            origin_adopted_counts[record_origin] += 1

        if record_origin == "capture_overwritten_by_edit":
            init_outcome = record.get("initialSelectionOutcome")
            init_key = init_outcome if isinstance(init_outcome, str) and init_outcome else "unknown"
            transition_counts[(init_key, outcome_key)] += 1
            if init_key != outcome_key:
                changed_selection_count += 1

        changes_val = selection.get("selectionChangesCount")
        if isinstance(changes_val, (int, float)):
            changes_sum += int(changes_val)

        adopted_model_id = selection.get("adoptedModelId")
        if isinstance(adopted_model_id, str) and adopted_model_id in MODEL_IDS:
            model_adopted_counts[adopted_model_id] += 1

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

        final_meal_raw = meal_name.get("finalValue")
        trimmed_final_meal = (
            final_meal_raw.strip() if isinstance(final_meal_raw, str) else ""
        )
        final_meal_cf = trimmed_final_meal.casefold() if trimmed_final_meal else ""

        final_cuisine_raw = cuisine.get("finalValue")
        trimmed_final_cuisine = (
            final_cuisine_raw.strip()
            if isinstance(final_cuisine_raw, str) and final_cuisine_raw.strip()
            else ""
        )

        predictions = record.get("predictions") if isinstance(record.get("predictions"), dict) else {}
        local_suggested_cf: set[str] = set()
        gemini_suggested_cf: set[str] = set()
        gemini_top1 = ""

        for model_id in MODEL_IDS:
            if model_id not in predictions:
                if model_id in LOCAL_MODEL_IDS:
                    model_status_counts[model_id]["missing"] += 1
                continue

            entry = predictions.get(model_id)
            if not isinstance(entry, dict):
                model_status_counts[model_id]["missing"] += 1
                continue

            model_present_counts[model_id] += 1
            status = entry.get("status")
            status_key = status if isinstance(status, str) and status else "unknown"
            model_status_counts[model_id][status_key] += 1
            suggested_names = entry.get("suggestedMealNames")
            normalized_names = (
                [
                    s.strip()
                    for s in suggested_names
                    if isinstance(s, str) and s.strip()
                ]
                if isinstance(suggested_names, list)
                else []
            )
            normalized_cf = [name.casefold() for name in normalized_names]

            if status_key == "success":
                if model_id in LOCAL_MODEL_IDS:
                    local_suggested_cf.update(normalized_cf)
                elif model_id == GEMINI_MODEL_ID:
                    gemini_suggested_cf.update(normalized_cf)
                    gemini_top1 = normalized_names[0] if normalized_names else ""

            has_any_suggestion = bool(
                len(normalized_names) > 0
                or entry.get("suggestedCuisineType")
                or entry.get("suggestedNoteDraft")
            )
            if status_key == "empty" or (status_key == "success" and not has_any_suggestion):
                model_empty_counts[model_id] += 1
            latency = entry.get("latencyMs")
            if isinstance(latency, (int, float)) and not math.isnan(float(latency)):
                model_latencies[model_id].append(float(latency))

            if final_meal_cf and status_key == "success" and normalized_cf:
                model_final_name_eval_counts[model_id] += 1
                if normalized_cf[0] == final_meal_cf:
                    model_final_name_top1_matches[model_id] += 1
                if final_meal_cf in normalized_cf:
                    model_final_name_top3_matches[model_id] += 1

            suggested_cuisine = entry.get("suggestedCuisineType")
            suggested_cuisine_str = (
                suggested_cuisine.strip()
                if isinstance(suggested_cuisine, str) and suggested_cuisine.strip()
                else ""
            )
            if trimmed_final_cuisine and status_key == "success" and suggested_cuisine_str:
                model_final_cuisine_eval_counts[model_id] += 1
                if suggested_cuisine_str == trimmed_final_cuisine:
                    model_final_cuisine_matches[model_id] += 1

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

        if trimmed_final_meal and (
            outcome_key in ("explicit_none", "implicit_none")
            or mn_status_key in ("edited", "manual_only", "skipped_manual_exists")
        ):
            unadopted_or_edited_final_meals[trimmed_final_meal] += 1

        if trimmed_final_meal and GEMINI_MODEL_ID in predictions:
            gemini_matched_final = final_meal_cf in gemini_suggested_cf
            local_missed_final = final_meal_cf not in local_suggested_cf
            gemini_adopted_kept = outcome_key == "adopted_gemini_flash_lite" and mn_status_key in (
                "kept_top1",
                "kept_chip",
            )
            if (gemini_adopted_kept and local_missed_final) or (
                gemini_matched_final and local_missed_final
            ):
                gemini_preferred_over_local[trimmed_final_meal] += 1

        if trimmed_final_meal and outcome_key == "adopted_gemini_flash_lite" and mn_status_key == "edited":
            auto_filled_val = meal_name.get("autoFilledValue")
            suggested_label = (
                auto_filled_val.strip()
                if isinstance(auto_filled_val, str) and auto_filled_val.strip()
                else gemini_top1 or "-"
            )
            gemini_edited_gaps[(suggested_label, trimmed_final_meal)] += 1

    adopted_total = sum(
        selection_counts[f"adopted_{model_id}"] for model_id in MODEL_IDS
    )
    explicit_none_count = selection_counts["explicit_none"]
    implicit_none_count = selection_counts["implicit_none"]

    per_model: dict[str, Any] = {}
    for model_id in MODEL_IDS:
        present_count = model_present_counts[model_id]
        status_counter = model_status_counts[model_id]
        latencies = model_latencies[model_id]
        adopted_count = model_adopted_counts[model_id]
        exact_mn = model_exact_meal_name_counts[model_id]
        exact_nd = model_exact_note_draft_counts[model_id]
        mn_eval = model_final_name_eval_counts[model_id]
        mn_top1 = model_final_name_top1_matches[model_id]
        mn_top3 = model_final_name_top3_matches[model_id]
        c_eval = model_final_cuisine_eval_counts[model_id]
        c_match = model_final_cuisine_matches[model_id]
        per_model[model_id] = {
            "present_count": present_count,
            "present_rate": safe_rate(present_count, total),
            "status_counts": dict(status_counter),
            "success_rate": safe_rate(status_counter.get("success", 0), present_count),
            "empty_rate": safe_rate(model_empty_counts.get(model_id, 0), present_count),
            "latency_ms": {
                "count": len(latencies),
                "mean": round(sum(latencies) / len(latencies), 2) if latencies else None,
                "p50": compute_percentile(latencies, 50),
                "p95": compute_percentile(latencies, 95),
            },
            "adopted_count": adopted_count,
            "adopted_rate": safe_rate(adopted_count, total),
            "adopted_rate_among_present": safe_rate(adopted_count, present_count),
            "meal_name_exact_kept_count": exact_mn,
            "meal_name_exact_kept_rate_among_adopted": safe_rate(exact_mn, adopted_count),
            "note_draft_kept_as_is_count": exact_nd,
            "note_draft_kept_as_is_rate_among_adopted": safe_rate(exact_nd, adopted_count),
            "final_ground_truth_agreement": {
                "meal_name_evaluated_count": mn_eval,
                "meal_name_top1_match_count": mn_top1,
                "meal_name_top1_match_rate": safe_rate(mn_top1, mn_eval),
                "meal_name_top3_match_count": mn_top3,
                "meal_name_top3_match_rate": safe_rate(mn_top3, mn_eval),
                "cuisine_evaluated_count": c_eval,
                "cuisine_match_count": c_match,
                "cuisine_match_rate": safe_rate(c_match, c_eval),
            },
        }

    return {
        "ingest": {
            "meal_id_overwrites_merged": 0,
            **ingest_stats,
        },
        "origin_filter": origin_filter,
        "total_records_before_filter": len(records),
        "total_records": total,
        "by_capture_source": {
            key: {"count": count, "rate": safe_rate(count, total)}
            for key, count in sorted(capture_sources.items())
        },
        "by_record_origin": {
            origin: {
                "count": origin_counts.get(origin, 0),
                "rate": safe_rate(origin_counts.get(origin, 0), total),
                "adopted_count": origin_adopted_counts.get(origin, 0),
                "adopted_rate": safe_rate(
                    origin_adopted_counts.get(origin, 0), origin_counts.get(origin, 0)
                ),
            }
            for origin in RECORD_ORIGINS
        },
        "edit_transitions": {
            "overwritten_count": origin_counts.get("capture_overwritten_by_edit", 0),
            "changed_selection_count": changed_selection_count,
            "pairs": [
                {"from": src, "to": dst, "count": cnt}
                for (src, dst), cnt in transition_counts.most_common()
            ],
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
        "gemini_preferred_over_local_meal_names": [
            {"value": value, "count": count}
            for value, count in gemini_preferred_over_local.most_common(top_n)
        ],
        "gemini_adopted_but_user_edited_meal_names": [
            {"geminiSuggested": suggested, "finalValue": final_val, "count": count}
            for (suggested, final_val), count in gemini_edited_gaps.most_common(top_n)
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
    by_origin = report["by_record_origin"]
    transitions = report["edit_transitions"]

    lines: list[str] = [
        "# AIモデル比較ログ分析レポート",
        "",
        "## 1. 読み込み概要",
        f"- 対象ファイル数: {ingest['files_read']}",
        f"- 由来フィルタ (`--origin`): `{report['origin_filter']}`",
        f"- 有効レコード数（重複排除後）: {total}",
        f"- 重複IDスキップ数: {ingest['duplicate_ids_skipped']}",
        f"- mealId上書き統合数: {ingest.get('meal_id_overwrites_merged', 0)}",
        f"- 不正行スキップ数: {ingest['malformed_lines']}",
        f"- 平均選択変更回数: {_fmt_num(selection['mean_selection_changes'])}",
        "",
        "## 2. 選択結果サマリー（最終採用）",
        "| 区分 | 件数 | 割合 |",
        "|---|---:|---:|",
        f"| いずれかを採用 (合計) | {selection['adopted_total']['count']} | {_fmt_pct(selection['adopted_total']['rate'])} |",
        f"| どれも選ばない (`explicit_none`) | {selection['explicit_none']['count']} | {_fmt_pct(selection['explicit_none']['rate'])} |",
        f"| 未選択のまま保存 (`implicit_none`) | {selection['implicit_none']['count']} | {_fmt_pct(selection['implicit_none']['rate'])} |",
        "",
        "## 3. 記録由来区分サマリー",
        "| 由来区分 (`recordOrigin`) | 件数 | 全体割合 | 採用数 (区分内採用率) |",
        "|---|---:|---:|---:|",
    ]

    for origin in RECORD_ORIGINS:
        o = by_origin[origin]
        lines.append(
            f"| `{origin}` | {o['count']} | {_fmt_pct(o['rate'])} | "
            f"{o['adopted_count']} ({_fmt_pct(o['adopted_rate'])}) |"
        )

    if transitions["overwritten_count"] > 0:
        lines.append(
            f"- 編集上書きで初回選択から変化した件数: {transitions['changed_selection_count']} / {transitions['overwritten_count']}件"
        )

    lines.extend(
        [
            "",
            "## 4. モデル別成績",
            "| モデル | 実行数 | 採用数 (全件比 / 実行内比) | success率 | empty率 | p50 / p95 (ms) | 最終料理名 Top1 / Top3一致率 | 最終ジャンル一致率 | 料理名そのまま維持率 (採用内) | noteDraft維持率 (採用内) |",
            "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|",
        ]
    )

    for model_id in MODEL_IDS:
        m = report["per_model"][model_id]
        lat = m["latency_ms"]
        lat_text = (
            f"{_fmt_num(lat['p50'])} / {_fmt_num(lat['p95'])}"
            if lat["p50"] is not None
            else "-"
        )
        gt = m["final_ground_truth_agreement"]
        gt_meal_text = (
            f"{_fmt_pct(gt['meal_name_top1_match_rate'])} / {_fmt_pct(gt['meal_name_top3_match_rate'])}"
        )
        lines.append(
            f"| `{model_id}` | {m['present_count']} | "
            f"{m['adopted_count']} ({_fmt_pct(m['adopted_rate'])} / {_fmt_pct(m['adopted_rate_among_present'])}) | "
            f"{_fmt_pct(m['success_rate'])} | {_fmt_pct(m['empty_rate'])} | "
            f"{lat_text} | {gt_meal_text} | {_fmt_pct(gt['cuisine_match_rate'])} | "
            f"{_fmt_pct(m['meal_name_exact_kept_rate_among_adopted'])} | "
            f"{_fmt_pct(m['note_draft_kept_as_is_rate_among_adopted'])} |"
        )

    mn = report["draft_outcomes"]["mealName"]
    cu = report["draft_outcomes"]["cuisine"]
    nd = report["draft_outcomes"]["noteDraft"]

    lines.extend(
        [
            "",
            "## 5. 下書きの最終記録への残存・編集内訳",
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
            "## 6. 未採用・編集で入力された最終料理名（上位）",
        ]
    )
    if not top_gaps:
        lines.append("- 該当なし")
    else:
        for item in top_gaps:
            lines.append(f"- {item['value']}: {item['count']}件")

    gemini_wins = report.get("gemini_preferred_over_local_meal_names", [])
    gemini_edited = report.get("gemini_adopted_but_user_edited_meal_names", [])
    lines.extend(
        [
            "",
            "## 7. ローカルモデル改善向けギャップ（Gemini比較）",
            "### ローカル未一致・Gemini採用/一致の最終料理名（上位）",
        ]
    )
    if not gemini_wins:
        lines.append("- 該当なし")
    else:
        for item in gemini_wins:
            lines.append(f"- {item['value']}: {item['count']}件")

    lines.extend(
        [
            "",
            "### Gemini採用後にユーザーが修正した料理名（上位）",
        ]
    )
    if not gemini_edited:
        lines.append("- 該当なし")
    else:
        for item in gemini_edited:
            lines.append(f"- `{item['geminiSuggested']}` → `{item['finalValue']}`: {item['count']}件")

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
    parser.add_argument(
        "--origin",
        choices=ORIGIN_FILTERS,
        default="all",
        help="Filter analyzed records by provenance (default: all).",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(sys.argv[1:] if argv is None else argv)
    for path in args.jsonl_files:
        if not path.is_file():
            print(f"Error: JSONL file not found: {path}", file=sys.stderr)
            return 1

    records, ingest_stats = load_jsonl_records(args.jsonl_files)
    report = analyze_records(
        records,
        ingest_stats,
        top_n=max(1, args.top_n),
        origin_filter=args.origin,
    )

    if args.format == "json":
        print(json.dumps(report, ensure_ascii=False, indent=2))
    else:
        print(format_markdown_report(report), end="")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
