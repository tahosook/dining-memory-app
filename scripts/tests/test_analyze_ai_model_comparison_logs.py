from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import analyze_ai_model_comparison_logs as analyzer


def make_record(
    record_id: str,
    *,
    capture_source: str = "camera",
    outcome: str = "adopted_cooking_method_9class",
    adopted_model_id: str | None = "cooking_method_9class",
    meal_name_status: str = "kept_top1",
    meal_name_final: str = "焼き魚",
    meal_name_similarity: float | None = 1.0,
    cuisine_status: str = "kept_as_is",
    note_draft_status: str = "not_applicable",
    note_draft_similarity: float | None = None,
    selection_changes: int = 1,
    latencies: dict[str, int | None] | None = None,
    statuses: dict[str, str] | None = None,
) -> dict:
    model_latencies = latencies or {
        "cooking_method_9class": 42,
        "universal_dining_23class": 58,
        "personal_dual_dish": 71,
    }
    model_statuses = statuses or {
        "cooking_method_9class": "success",
        "universal_dining_23class": "success",
        "personal_dual_dish": "success",
    }
    return {
        "schemaVersion": 1,
        "id": record_id,
        "recordedAt": 1733800000000,
        "mealId": f"meal-{record_id}",
        "captureSource": capture_source,
        "predictions": {
            model_id: {
                "modelVersion": "v2.0.0",
                "status": model_statuses[model_id],
                "latencyMs": model_latencies[model_id],
                "topRawLabels": None,
                "suggestedMealNames": (
                    [meal_name_final]
                    if model_statuses[model_id] == "success"
                    else []
                ),
                "suggestedCuisineType": "和食" if model_statuses[model_id] == "success" else None,
                "suggestedNoteDraft": None,
            }
            for model_id in analyzer.MODEL_IDS
        },
        "selection": {
            "outcome": outcome,
            "adoptedModelId": adopted_model_id,
            "selectedMealNameRank": 1 if adopted_model_id else None,
            "selectionChangesCount": selection_changes,
            "visitedModels": [adopted_model_id] if adopted_model_id else [],
        },
        "draftOutcomes": {
            "mealName": {
                "status": meal_name_status,
                "autoFilledValue": "焼き魚" if adopted_model_id else None,
                "finalValue": meal_name_final,
                "finalWasBlank": len(meal_name_final.strip()) == 0,
                "similarity": meal_name_similarity,
            },
            "cuisine": {
                "status": cuisine_status,
                "autoFilledValue": "和食" if adopted_model_id else None,
                "finalValue": "和食",
            },
            "noteDraft": {
                "status": note_draft_status,
                "wasAutoFilled": note_draft_status in (
                    "kept_as_is",
                    "edited_appended",
                    "edited_modified",
                    "deleted",
                ),
                "wasRolledBackOnSwitch": note_draft_status == "rolled_back_on_switch",
                "draftLength": 14 if adopted_model_id == "personal_dual_dish" else None,
                "finalNotesLength": 14 if note_draft_status != "not_applicable" else 0,
                "similarity": note_draft_similarity,
            },
        },
        "finalMeta": {
            "isHomemade": True,
            "hasNotes": note_draft_status != "not_applicable",
        },
    }


class AnalyzeAiModelComparisonLogsTests(unittest.TestCase):
    def test_load_jsonl_deduplicates_ids_and_skips_malformed_lines(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            file1 = Path(tmpdir) / "part1.jsonl"
            file2 = Path(tmpdir) / "part2.jsonl"

            rec1 = make_record("rec-1")
            rec2 = make_record(
                "rec-2",
                capture_source="library",
                outcome="explicit_none",
                adopted_model_id=None,
                meal_name_status="manual_only",
                meal_name_final="手作りカレー",
                meal_name_similarity=None,
                cuisine_status="manual_only",
                selection_changes=2,
            )

            file1.write_text(
                "\n".join(
                    [
                        json.dumps(rec1, ensure_ascii=False),
                        "{broken-json",
                        json.dumps(["not", "an", "object"]),
                        json.dumps({"missing": "id"}),
                        "",
                    ]
                )
                + "\n",
                encoding="utf-8",
            )
            file2.write_text(
                "\n".join(
                    [
                        json.dumps(rec1, ensure_ascii=False),
                        json.dumps(rec2, ensure_ascii=False),
                    ]
                )
                + "\n",
                encoding="utf-8",
            )

            records, ingest = analyzer.load_jsonl_records([file1, file2])
            self.assertEqual(len(records), 2)
            self.assertEqual(ingest["files_read"], 2)
            self.assertEqual(ingest["duplicate_ids_skipped"], 1)
            self.assertEqual(ingest["malformed_lines"], 3)

    def test_load_jsonl_rejects_records_missing_required_schema_before_dedup(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            file_path = Path(tmpdir) / "schema_cases.jsonl"

            valid_rec = make_record("rec-valid")

            missing_predictions = make_record("rec-no-pred")
            del missing_predictions["predictions"]

            missing_one_model = make_record("rec-partial-pred")
            del missing_one_model["predictions"]["personal_dual_dish"]

            invalid_selection = make_record("rec-bad-sel")
            invalid_selection["selection"]["outcome"] = "adopted_personal_dual_dish"
            invalid_selection["selection"]["adoptedModelId"] = "cooking_method_9class"

            missing_draft_outcomes = make_record("rec-no-draft")
            del missing_draft_outcomes["draftOutcomes"]

            # Put a schema-invalid stub with the SAME id before the valid record.
            # Because schema validation runs before ID deduplication, the valid record must still load.
            stub_same_id = {"id": "rec-valid", "schemaVersion": 1}

            lines = [
                json.dumps(stub_same_id, ensure_ascii=False),
                json.dumps(missing_predictions, ensure_ascii=False),
                json.dumps(missing_one_model, ensure_ascii=False),
                json.dumps(invalid_selection, ensure_ascii=False),
                json.dumps(missing_draft_outcomes, ensure_ascii=False),
                json.dumps(valid_rec, ensure_ascii=False),
            ]
            file_path.write_text("\n".join(lines) + "\n", encoding="utf-8")

            records, ingest = analyzer.load_jsonl_records([file_path])
            self.assertEqual(len(records), 1)
            self.assertEqual(records[0]["id"], "rec-valid")
            self.assertEqual(ingest["valid_records"], 1)
            self.assertEqual(ingest["duplicate_ids_skipped"], 0)
            self.assertEqual(ingest["malformed_lines"], 5)

            report = analyzer.analyze_records(records, ingest)
            self.assertEqual(report["total_records"], 1)
            self.assertAlmostEqual(report["selection_summary"]["adopted_total"]["rate"], 1.0)

    def test_load_jsonl_rejects_unsupported_schema_versions(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            file_path = Path(tmpdir) / "schema_versions.jsonl"

            valid_v1 = make_record("rec-v1")

            future_v2 = make_record("rec-v2")
            future_v2["schemaVersion"] = 2

            zero_v0 = make_record("rec-v0")
            zero_v0["schemaVersion"] = 0

            bool_v = make_record("rec-bool")
            bool_v["schemaVersion"] = True

            str_v1 = make_record("rec-str")
            str_v1["schemaVersion"] = "1"

            lines = [
                json.dumps(future_v2, ensure_ascii=False),
                json.dumps(zero_v0, ensure_ascii=False),
                json.dumps(bool_v, ensure_ascii=False),
                json.dumps(str_v1, ensure_ascii=False),
                json.dumps(valid_v1, ensure_ascii=False),
            ]
            file_path.write_text("\n".join(lines) + "\n", encoding="utf-8")

            records, ingest = analyzer.load_jsonl_records([file_path])
            self.assertEqual(len(records), 1)
            self.assertEqual(records[0]["id"], "rec-v1")
            self.assertEqual(ingest["valid_records"], 1)
            self.assertEqual(ingest["malformed_lines"], 4)

    def test_analyze_records_computes_model_adoption_latency_and_draft_retention(self) -> None:
        records = [
            make_record(
                "r1",
                outcome="adopted_cooking_method_9class",
                adopted_model_id="cooking_method_9class",
                meal_name_status="kept_top1",
                meal_name_similarity=1.0,
                latencies={
                    "cooking_method_9class": 40,
                    "universal_dining_23class": 60,
                    "personal_dual_dish": 80,
                },
            ),
            make_record(
                "r2",
                outcome="adopted_personal_dual_dish",
                adopted_model_id="personal_dual_dish",
                meal_name_status="edited",
                meal_name_final="鮭の塩焼き定食",
                meal_name_similarity=0.5,
                note_draft_status="edited_appended",
                note_draft_similarity=0.72,
                latencies={
                    "cooking_method_9class": 60,
                    "universal_dining_23class": 90,
                    "personal_dual_dish": 100,
                },
                statuses={
                    "cooking_method_9class": "success",
                    "universal_dining_23class": "empty",
                    "personal_dual_dish": "success",
                },
            ),
            make_record(
                "r3",
                capture_source="library",
                outcome="adopted_personal_dual_dish",
                adopted_model_id="personal_dual_dish",
                meal_name_status="kept_chip",
                meal_name_final="焼き魚",
                meal_name_similarity=1.0,
                note_draft_status="kept_as_is",
                note_draft_similarity=1.0,
                latencies={
                    "cooking_method_9class": 50,
                    "universal_dining_23class": None,
                    "personal_dual_dish": 120,
                },
                statuses={
                    "cooking_method_9class": "success",
                    "universal_dining_23class": "failed",
                    "personal_dual_dish": "success",
                },
            ),
            make_record(
                "r4",
                outcome="explicit_none",
                adopted_model_id=None,
                meal_name_status="manual_only",
                meal_name_final="特製チャーハン",
                meal_name_similarity=None,
                cuisine_status="manual_only",
                note_draft_status="rolled_back_on_switch",
                note_draft_similarity=0.0,
                latencies={
                    "cooking_method_9class": 70,
                    "universal_dining_23class": 110,
                    "personal_dual_dish": 140,
                },
            ),
        ]

        report = analyzer.analyze_records(
            records,
            {
                "files_read": 1,
                "non_empty_lines": 4,
                "valid_records": 4,
                "duplicate_ids_skipped": 0,
                "malformed_lines": 0,
            },
        )

        self.assertEqual(report["total_records"], 4)
        self.assertEqual(report["selection_summary"]["adopted_total"]["count"], 3)
        self.assertAlmostEqual(report["selection_summary"]["adopted_total"]["rate"], 0.75)
        self.assertEqual(report["selection_summary"]["explicit_none"]["count"], 1)
        self.assertAlmostEqual(report["selection_summary"]["explicit_none"]["rate"], 0.25)

        personal = report["per_model"]["personal_dual_dish"]
        self.assertEqual(personal["adopted_count"], 2)
        self.assertAlmostEqual(personal["meal_name_exact_kept_rate_among_adopted"], 0.5)
        self.assertAlmostEqual(personal["note_draft_kept_as_is_rate_among_adopted"], 0.5)
        self.assertEqual(personal["latency_ms"]["p50"], 110.0)

        universal = report["per_model"]["universal_dining_23class"]
        self.assertAlmostEqual(universal["empty_rate"], 0.25)
        self.assertEqual(universal["status_counts"]["failed"], 1)

        top_gaps = report["top_unadopted_or_edited_final_meal_names"]
        gap_values = [item["value"] for item in top_gaps]
        self.assertIn("鮭の塩焼き定食", gap_values)
        self.assertIn("特製チャーハン", gap_values)

        markdown = analyzer.format_markdown_report(report)
        self.assertIn("# AIモデル比較ログ分析レポート", markdown)
        self.assertIn("personal_dual_dish", markdown)
        self.assertIn("特製チャーハン", markdown)

    def test_empty_records_handles_zero_division_safely(self) -> None:
        report = analyzer.analyze_records(
            [],
            {
                "files_read": 1,
                "non_empty_lines": 0,
                "valid_records": 0,
                "duplicate_ids_skipped": 0,
                "malformed_lines": 0,
            },
        )
        self.assertEqual(report["total_records"], 0)
        self.assertIsNone(report["selection_summary"]["adopted_total"]["rate"])
        markdown = analyzer.format_markdown_report(report)
        self.assertIn("有効レコード数（重複排除後）: 0", markdown)
        self.assertIn("- 該当なし", markdown)


if __name__ == "__main__":
    unittest.main()
