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
    meal_name_autofilled: str | None = None,
    meal_name_similarity: float | None = 1.0,
    cuisine_status: str = "kept_as_is",
    cuisine_final: str | None = "和食",
    note_draft_status: str = "not_applicable",
    note_draft_similarity: float | None = None,
    selection_changes: int = 1,
    latencies: dict[str, int | None] | None = None,
    statuses: dict[str, str] | None = None,
    include_gemini: bool = False,
    gemini_suggestions: list[str] | None = None,
    gemini_cuisine: str | None = "和食",
    gemini_latency: int | None = 520,
    gemini_status: str = "success",
    local_suggestions: dict[str, list[str]] | None = None,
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
    predictions: dict[str, dict] = {
        model_id: {
            "modelVersion": "v2.0.0",
            "status": model_statuses[model_id],
            "latencyMs": model_latencies[model_id],
            "topRawLabels": None,
            "suggestedMealNames": (
                local_suggestions[model_id]
                if local_suggestions and model_id in local_suggestions
                else ([meal_name_final] if model_statuses[model_id] == "success" else [])
            ),
            "suggestedCuisineType": "和食" if model_statuses[model_id] == "success" else None,
            "suggestedNoteDraft": None,
        }
        for model_id in analyzer.LOCAL_MODEL_IDS
    }
    if include_gemini:
        predictions[analyzer.GEMINI_MODEL_ID] = {
            "modelVersion": "gemini-3.5-flash-lite",
            "status": gemini_status,
            "latencyMs": gemini_latency,
            "topRawLabels": None,
            "suggestedMealNames": (
                gemini_suggestions
                if gemini_suggestions is not None
                else ([meal_name_final] if gemini_status == "success" else [])
            ),
            "suggestedCuisineType": gemini_cuisine if gemini_status == "success" else None,
            "suggestedNoteDraft": "主菜メモ" if gemini_status == "success" else None,
        }
    return {
        "schemaVersion": 1,
        "id": record_id,
        "recordedAt": 1733800000000,
        "mealId": f"meal-{record_id}",
        "captureSource": capture_source,
        "predictions": predictions,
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
                "autoFilledValue": (
                    meal_name_autofilled
                    if meal_name_autofilled is not None
                    else ("焼き魚" if adopted_model_id else None)
                ),
                "finalValue": meal_name_final,
                "finalWasBlank": len(meal_name_final.strip()) == 0,
                "similarity": meal_name_similarity,
            },
            "cuisine": {
                "status": cuisine_status,
                "autoFilledValue": "和食" if adopted_model_id else None,
                "finalValue": cuisine_final,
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
                "draftLength": 14 if adopted_model_id in ("personal_dual_dish", analyzer.GEMINI_MODEL_ID) else None,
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

    def test_load_jsonl_merges_overwritten_meal_ids_and_accepts_legacy_and_rejects_bad_provenance(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            day1 = Path(tmpdir) / "day1.jsonl"
            day2 = Path(tmpdir) / "day2.jsonl"

            # Legacy PR3 record (without recordOrigin / editedAfterCapture / editedAt / editCount / initialSelectionOutcome)
            legacy_capture = make_record(
                "log-m1",
                outcome="explicit_none",
                adopted_model_id=None,
                meal_name_status="manual_only",
                meal_name_final="手入力",
                meal_name_similarity=None,
            )

            # Overwritten record exported later (same id & mealId, newer editedAt & editCount=1)
            overwritten_edit = make_record(
                "log-m1",
                outcome="adopted_personal_dual_dish",
                adopted_model_id="personal_dual_dish",
                meal_name_status="kept_top1",
                meal_name_final="焼き鮭",
                meal_name_similarity=1.0,
            )
            overwritten_edit["recordOrigin"] = "capture_overwritten_by_edit"
            overwritten_edit["editedAfterCapture"] = True
            overwritten_edit["editedAt"] = 1733900000000
            overwritten_edit["editCount"] = 1
            overwritten_edit["initialSelectionOutcome"] = "explicit_none"

            edit_only_legacy = make_record(
                "log-legacy-1",
                capture_source="edit",
                outcome="adopted_cooking_method_9class",
                adopted_model_id="cooking_method_9class",
            )
            edit_only_legacy["recordOrigin"] = "edit_only_no_capture_log"
            edit_only_legacy["editedAfterCapture"] = True
            edit_only_legacy["editedAt"] = 1733900500000
            edit_only_legacy["editCount"] = 1
            edit_only_legacy["initialSelectionOutcome"] = None

            bad_origin = make_record("bad-origin")
            bad_origin["recordOrigin"] = "invalid_origin"

            bad_capture_src = make_record("bad-src", capture_source="unknown_src")

            bad_edit_count = make_record("bad-cnt")
            bad_edit_count["editCount"] = -1

            day1.write_text(
                json.dumps(legacy_capture, ensure_ascii=False) + "\n",
                encoding="utf-8",
            )
            day2.write_text(
                "\n".join(
                    [
                        json.dumps(overwritten_edit, ensure_ascii=False),
                        json.dumps(edit_only_legacy, ensure_ascii=False),
                        json.dumps(bad_origin, ensure_ascii=False),
                        json.dumps(bad_capture_src, ensure_ascii=False),
                        json.dumps(bad_edit_count, ensure_ascii=False),
                    ]
                )
                + "\n",
                encoding="utf-8",
            )

            # Verify merging works regardless of file order (day1 -> day2 AND day2 -> day1)
            for ordered_paths in ([day1, day2], [day2, day1]):
                records, ingest = analyzer.load_jsonl_records(ordered_paths)
                self.assertEqual(len(records), 2)
                self.assertEqual(ingest["valid_records"], 2)
                self.assertEqual(ingest["duplicate_ids_skipped"], 0)
                self.assertEqual(ingest["meal_id_overwrites_merged"], 1)
                self.assertEqual(ingest["malformed_lines"], 3)

                by_id = {r["id"]: r for r in records}
                self.assertEqual(by_id["log-m1"]["recordOrigin"], "capture_overwritten_by_edit")
                self.assertEqual(
                    by_id["log-m1"]["selection"]["outcome"], "adopted_personal_dual_dish"
                )

                report_all = analyzer.analyze_records(records, ingest, origin_filter="all")
                self.assertEqual(report_all["total_records"], 2)
                self.assertAlmostEqual(
                    report_all["selection_summary"]["adopted_total"]["rate"], 1.0
                )
                self.assertEqual(
                    report_all["by_record_origin"]["capture_overwritten_by_edit"]["count"], 1
                )
                self.assertEqual(
                    report_all["by_record_origin"]["edit_only_no_capture_log"]["count"], 1
                )
                self.assertEqual(report_all["edit_transitions"]["changed_selection_count"], 1)

                report_capture = analyzer.analyze_records(records, ingest, origin_filter="capture")
                self.assertEqual(report_capture["total_records"], 1)
                self.assertEqual(report_capture["origin_filter"], "capture")

                report_edit_only = analyzer.analyze_records(
                    records, ingest, origin_filter="edit_only"
                )
                self.assertEqual(report_edit_only["total_records"], 1)
                self.assertEqual(
                    report_edit_only["by_record_origin"]["edit_only_no_capture_log"]["count"], 1
                )

                markdown = analyzer.format_markdown_report(report_all)
                self.assertIn("mealId上書き統合数: 1", markdown)
                self.assertIn("記録由来区分サマリー", markdown)

    def test_mixed_3model_and_gemini_jsonl_validation_rates_ground_truth_and_gaps(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            mixed_path = Path(tmpdir) / "mixed.jsonl"

            # 1. Legacy 3-model record without gemini_flash_lite
            legacy_rec = make_record("rec-legacy", meal_name_final="焼き魚")

            # 2. Gemini-enabled record where Gemini won and local missed
            gemini_win = make_record(
                "rec-gem-win",
                outcome="adopted_gemini_flash_lite",
                adopted_model_id="gemini_flash_lite",
                meal_name_status="kept_top1",
                meal_name_final="サバの味噌煮定食",
                meal_name_autofilled="サバの味噌煮定食",
                note_draft_status="kept_as_is",
                note_draft_similarity=1.0,
                include_gemini=True,
                gemini_suggestions=["サバの味噌煮定食", "鯖味噌"],
                gemini_cuisine="和食",
                local_suggestions={
                    "cooking_method_9class": ["煮物"],
                    "universal_dining_23class": ["定食"],
                    "personal_dual_dish": ["焼き鮭"],
                },
            )

            # 3. Gemini-enabled record where Gemini was adopted but user edited final dish name
            gemini_edited = make_record(
                "rec-gem-edit",
                outcome="adopted_gemini_flash_lite",
                adopted_model_id="gemini_flash_lite",
                meal_name_status="edited",
                meal_name_final="特製担々麺",
                meal_name_autofilled="ラーメン",
                meal_name_similarity=0.2,
                cuisine_status="edited",
                cuisine_final="中華",
                note_draft_status="edited_modified",
                note_draft_similarity=0.3,
                include_gemini=True,
                gemini_suggestions=["ラーメン", "担々麺"],
                gemini_cuisine="中華",
                local_suggestions={
                    "cooking_method_9class": ["麺類"],
                    "universal_dining_23class": ["麺類"],
                    "personal_dual_dish": ["ラーメン"],
                },
            )

            # 4. Gemini-enabled record where Gemini failed (offline) and local won
            gemini_offline = make_record(
                "rec-gem-off",
                outcome="adopted_cooking_method_9class",
                adopted_model_id="cooking_method_9class",
                meal_name_status="kept_top1",
                meal_name_final="唐揚げ",
                include_gemini=True,
                gemini_status="error",
                gemini_suggestions=[],
                gemini_latency=15,
            )

            # 5. Malformed: outcome is adopted_gemini_flash_lite but predictions.gemini_flash_lite is missing
            bad_missing_gemini = make_record(
                "rec-bad-missing-gem",
                outcome="adopted_gemini_flash_lite",
                adopted_model_id="gemini_flash_lite",
                include_gemini=False,
            )

            # 6. Malformed: predictions.gemini_flash_lite is invalid (not a dict)
            bad_gemini_entry = make_record("rec-bad-gem-entry", include_gemini=True)
            bad_gemini_entry["predictions"]["gemini_flash_lite"] = "corrupted"

            mixed_path.write_text(
                "\n".join(
                    [
                        json.dumps(legacy_rec, ensure_ascii=False),
                        json.dumps(gemini_win, ensure_ascii=False),
                        json.dumps(gemini_edited, ensure_ascii=False),
                        json.dumps(gemini_offline, ensure_ascii=False),
                        json.dumps(bad_missing_gemini, ensure_ascii=False),
                        json.dumps(bad_gemini_entry, ensure_ascii=False),
                    ]
                )
                + "\n",
                encoding="utf-8",
            )

            records, ingest = analyzer.load_jsonl_records([mixed_path])
            self.assertEqual(len(records), 4)
            self.assertEqual(ingest["malformed_lines"], 2)

            report = analyzer.analyze_records(records, ingest)
            self.assertEqual(report["total_records"], 4)

            gem = report["per_model"]["gemini_flash_lite"]
            self.assertEqual(gem["present_count"], 3)
            self.assertAlmostEqual(gem["present_rate"], 0.75)
            self.assertEqual(gem["adopted_count"], 2)
            # 2 / 4 total records = 0.50; 2 / 3 Gemini-present sessions = 0.6667
            self.assertAlmostEqual(gem["adopted_rate"], 0.5)
            self.assertAlmostEqual(gem["adopted_rate_among_present"], 0.6667, places=4)
            self.assertAlmostEqual(gem["success_rate"], 0.6667, places=4)
            self.assertEqual(gem["status_counts"]["error"], 1)

            gt = gem["final_ground_truth_agreement"]
            self.assertEqual(gt["meal_name_evaluated_count"], 2)
            self.assertEqual(gt["meal_name_top1_match_count"], 1)
            self.assertAlmostEqual(gt["meal_name_top1_match_rate"], 0.5, places=4)
            self.assertEqual(gt["cuisine_evaluated_count"], 2)
            self.assertEqual(gt["cuisine_match_count"], 2)
            self.assertAlmostEqual(gt["cuisine_match_rate"], 1.0, places=4)

            self.assertEqual(
                report["gemini_preferred_over_local_meal_names"],
                [{"value": "サバの味噌煮定食", "count": 1}],
            )
            self.assertEqual(
                report["gemini_adopted_but_user_edited_meal_names"],
                [{"geminiSuggested": "ラーメン", "finalValue": "特製担々麺", "count": 1}],
            )

            markdown = analyzer.format_markdown_report(report)
            self.assertIn("`gemini_flash_lite`", markdown)
            self.assertIn("## 7. ローカルモデル改善向けギャップ（Gemini比較）", markdown)
            self.assertIn("サバの味噌煮定食", markdown)
            self.assertIn("`ラーメン` → `特製担々麺`", markdown)

    def test_ground_truth_agreement_excludes_empty_and_non_success_predictions(self) -> None:
        rec_success_both = make_record(
            "rec-gt-1",
            meal_name_final="焼き鮭",
            cuisine_final="和食",
            include_gemini=True,
            gemini_status="success",
            gemini_suggestions=["焼き鮭"],
            gemini_cuisine="和食",
        )
        rec_success_empty_suggestions = make_record(
            "rec-gt-2",
            meal_name_final="唐揚げ",
            cuisine_final="和食",
            include_gemini=True,
            gemini_status="success",
            gemini_suggestions=[],
            gemini_cuisine=None,
        )
        rec_status_empty = make_record(
            "rec-gt-3",
            meal_name_final="オムライス",
            cuisine_final="洋食",
            include_gemini=True,
            gemini_status="empty",
            gemini_suggestions=[],
            gemini_cuisine=None,
        )
        rec_status_error = make_record(
            "rec-gt-4",
            meal_name_final="カレー",
            cuisine_final="洋食",
            include_gemini=True,
            gemini_status="error",
            gemini_suggestions=["カレー"],
            gemini_cuisine="洋食",
        )

        report = analyzer.analyze_records(
            [rec_success_both, rec_success_empty_suggestions, rec_status_empty, rec_status_error],
            {
                "files_read": 1,
                "non_empty_lines": 4,
                "valid_records": 4,
                "duplicate_ids_skipped": 0,
                "malformed_lines": 0,
            },
        )
        gt = report["per_model"]["gemini_flash_lite"]["final_ground_truth_agreement"]
        self.assertEqual(gt["meal_name_evaluated_count"], 1)
        self.assertEqual(gt["meal_name_top1_match_count"], 1)
        self.assertAlmostEqual(gt["meal_name_top1_match_rate"], 1.0)
        self.assertEqual(gt["cuisine_evaluated_count"], 1)
        self.assertEqual(gt["cuisine_match_count"], 1)
        self.assertAlmostEqual(gt["cuisine_match_rate"], 1.0)


if __name__ == "__main__":
    unittest.main()
