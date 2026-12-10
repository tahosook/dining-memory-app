package com.tahosook.diningmemory

import java.io.File
import java.io.FileNotFoundException
import java.io.IOException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

class MediaPipeMealInputAssistMultiModelTest {
  private class FakeClassifier(
    val id: String,
    private val throwOnClose: Boolean = false,
  ) {
    var closedCount: Int = 0
      private set

    fun close() {
      closedCount += 1
      if (throwOnClose) {
        throw RuntimeException("Simulated close failure for $id")
      }
    }
  }

  @Test
  fun `retains all 4 models simultaneously in classifier cache without eviction`() {
    val cache = MediaPipeClassifierCache<FakeClassifier> { it.close() }
    val stamp = MediaPipeModelFileStamp(exists = true, length = 1024L, lastModified = 100L)

    val classifiers = ALL_SUPPORTED_MEDIAPIPE_MODEL_IDS.associateWith { FakeClassifier(it) }
    classifiers.forEach { (id, classifier) ->
      cache.put(id, classifier, stamp)
    }

    assertEquals(4, cache.size())
    assertEquals(ALL_SUPPORTED_MEDIAPIPE_MODEL_IDS.toSet(), cache.cachedModelIds())

    ALL_SUPPORTED_MEDIAPIPE_MODEL_IDS.forEach { id ->
      val cached = cache.getIfFresh(id, stamp)
      assertSame(classifiers[id], cached)
      assertEquals(0, classifiers[id]?.closedCount)
    }
  }

  @Test
  fun `evicts and closes cached classifier when file stamp changes or file is deleted`() {
    val cache = MediaPipeClassifierCache<FakeClassifier> { it.close() }
    val initialStamp = MediaPipeModelFileStamp(exists = true, length = 100L, lastModified = 1000L)
    val first = FakeClassifier("v1")
    cache.put(MODEL_ID_COOKING_METHOD_9CLASS, first, initialStamp)

    // File replaced (length or timestamp changed)
    val updatedStamp = MediaPipeModelFileStamp(exists = true, length = 200L, lastModified = 2000L)
    assertNull(cache.getIfFresh(MODEL_ID_COOKING_METHOD_9CLASS, updatedStamp))
    assertEquals(1, first.closedCount)
    assertEquals(0, cache.size())

    val second = FakeClassifier("v2")
    cache.put(MODEL_ID_COOKING_METHOD_9CLASS, second, updatedStamp)
    assertSame(second, cache.getIfFresh(MODEL_ID_COOKING_METHOD_9CLASS, updatedStamp))

    // File deleted
    val missingStamp = MediaPipeModelFileStamp(exists = false, length = -1L, lastModified = -1L)
    assertNull(cache.getIfFresh(MODEL_ID_COOKING_METHOD_9CLASS, missingStamp))
    assertEquals(1, second.closedCount)
    assertEquals(0, cache.size())
  }

  @Test
  fun `clear closes all cached classifiers even when one close throws`() {
    val cache = MediaPipeClassifierCache<FakeClassifier> { it.close() }
    val stamp = MediaPipeModelFileStamp(exists = true, length = 500L, lastModified = 500L)

    val c1 = FakeClassifier(MODEL_ID_COOKING_METHOD_9CLASS)
    val c2 = FakeClassifier(MODEL_ID_UNIVERSAL_DINING_23CLASS, throwOnClose = true)
    val c3 = FakeClassifier(MODEL_ID_PERSONAL_MAIN_DISH)
    val c4 = FakeClassifier(MODEL_ID_PERSONAL_SIDE_DISH)

    cache.put(MODEL_ID_COOKING_METHOD_9CLASS, c1, stamp)
    cache.put(MODEL_ID_UNIVERSAL_DINING_23CLASS, c2, stamp)
    cache.put(MODEL_ID_PERSONAL_MAIN_DISH, c3, stamp)
    cache.put(MODEL_ID_PERSONAL_SIDE_DISH, c4, stamp)

    cache.clear()

    assertEquals(0, cache.size())
    assertEquals(1, c1.closedCount)
    assertEquals(1, c2.closedCount)
    assertEquals(1, c3.closedCount)
    assertEquals(1, c4.closedCount)
  }

  @Test
  fun `readFileStamp reports existence, length, and lastModified accurately`() {
    val tempDir = File.createTempFile("mp-stamp-dir", "")
    tempDir.delete()
    tempDir.mkdirs()

    try {
      val missingFile = File(tempDir, "missing.task")
      val missingStamp = MediaPipeMealInputAssistSupport.readFileStamp(missingFile)
      assertFalse(missingStamp.exists)
      assertEquals(-1L, missingStamp.length)
      assertEquals(-1L, missingStamp.lastModified)

      val dirStamp = MediaPipeMealInputAssistSupport.readFileStamp(tempDir)
      assertFalse(dirStamp.exists)

      val validFile = File(tempDir, "model.task")
      validFile.writeText("1234567890")
      val validStamp = MediaPipeMealInputAssistSupport.readFileStamp(validFile)
      assertTrue(validStamp.exists)
      assertEquals(10L, validStamp.length)
      assertEquals(validFile.lastModified(), validStamp.lastModified)
    } finally {
      tempDir.deleteRecursively()
    }
  }

  @Test
  fun `normalizes batch model IDs and resolves default prewarm list`() {
    assertEquals(
      listOf(MODEL_ID_COOKING_METHOD_9CLASS, MODEL_ID_UNIVERSAL_DINING_23CLASS),
      MediaPipeMealInputAssistSupport.normalizeBatchModelIds(
        listOf("  cooking_method_9class ", null, "", "universal_dining_23class", "cooking_method_9class"),
      ),
    )

    assertEquals(
      ALL_SUPPORTED_MEDIAPIPE_MODEL_IDS,
      MediaPipeMealInputAssistSupport.resolvePrewarmModelIds(null),
    )
    assertEquals(
      ALL_SUPPORTED_MEDIAPIPE_MODEL_IDS,
      MediaPipeMealInputAssistSupport.resolvePrewarmModelIds(listOf("  ", null)),
    )
    assertEquals(
      listOf(MODEL_ID_PERSONAL_MAIN_DISH),
      MediaPipeMealInputAssistSupport.resolvePrewarmModelIds(listOf(" personal_main_dish ")),
    )
  }

  @Test
  fun `runBatchModelClassification isolates per-model errors and preserves healthy results`() {
    val report = MediaPipeMealInputAssistSupport.runBatchModelClassification(
      modelIds = listOf(
        MODEL_ID_COOKING_METHOD_9CLASS,
        MODEL_ID_UNIVERSAL_DINING_23CLASS,
        MODEL_ID_PERSONAL_MAIN_DISH,
        MODEL_ID_PERSONAL_SIDE_DISH,
        "unknown_model",
      ),
      ensureClassifier = { spec ->
        when (spec.id) {
          MODEL_ID_UNIVERSAL_DINING_23CLASS -> throw FileNotFoundException("Missing universal file")
          MODEL_ID_PERSONAL_SIDE_DISH -> throw IOException("Corrupt side file")
          else -> spec.id
        }
      },
      classify = { classifierId ->
        when (classifierId) {
          MODEL_ID_PERSONAL_MAIN_DISH -> throw IllegalStateException("Inference runtime crash")
          else -> listOf(
            MediaPipeCategoryPayload(label = " fish_dish ", score = 1.4, index = 0, displayName = " Fish "),
            MediaPipeCategoryPayload(label = " ", score = 0.2),
          )
        }
      },
    )

    assertEquals(5, report.outcomes.size)
    assertTrue(report.totalLatencyMs >= 0.0)

    val cookingOutcome = report.outcomes[MODEL_ID_COOKING_METHOD_9CLASS]
    assertTrue(cookingOutcome is MediaPipeBatchModelOutcome.Success)
    val cookingSuccess = cookingOutcome as MediaPipeBatchModelOutcome.Success
    assertEquals(MODEL_ID_COOKING_METHOD_9CLASS, cookingSuccess.resolvedSpecId)
    assertEquals(
      listOf(MediaPipeCategoryPayload(label = "fish_dish", score = 1.0, index = 0, displayName = "Fish")),
      cookingSuccess.categories,
    )

    val universalFailure = report.outcomes[MODEL_ID_UNIVERSAL_DINING_23CLASS] as MediaPipeBatchModelOutcome.Failure
    assertEquals("E_MODEL_MISSING", universalFailure.errorCode)

    val mainFailure = report.outcomes[MODEL_ID_PERSONAL_MAIN_DISH] as MediaPipeBatchModelOutcome.Failure
    assertEquals("E_CLASSIFICATION_FAILED", mainFailure.errorCode)

    val sideFailure = report.outcomes[MODEL_ID_PERSONAL_SIDE_DISH] as MediaPipeBatchModelOutcome.Failure
    assertEquals("E_MODEL_LOAD_FAILED", sideFailure.errorCode)

    val unknownFailure = report.outcomes["unknown_model"] as MediaPipeBatchModelOutcome.Failure
    assertEquals("E_INVALID_MODEL_ID", unknownFailure.errorCode)
  }

  @Test
  fun `runBatchModelClassification returns empty outcomes when modelIds is empty`() {
    var ensureCalled = false
    var classifyCalled = false
    val report = MediaPipeMealInputAssistSupport.runBatchModelClassification(
      modelIds = listOf(" ", null),
      ensureClassifier = {
        ensureCalled = true
        it.id
      },
      classify = {
        classifyCalled = true
        emptyList()
      },
    )

    assertFalse(ensureCalled)
    assertFalse(classifyCalled)
    assertTrue(report.outcomes.isEmpty())
    assertEquals(0.0, report.totalLatencyMs, 0.0)
  }

  @Test
  fun `prewarmModels warms cache so subsequent batch classification performs zero reloads`() {
    val tempDir = File.createTempFile("mp-prewarm-dir", "")
    tempDir.delete()
    tempDir.mkdirs()

    try {
      // Create 3 valid model files, leave personal_side_dish missing
      listOf(
        "meal-input-assist.task",
        "universal_dining_23class.task",
        "personal_main_dish.task",
      ).forEach { fileName ->
        File(tempDir, fileName).writeText("dummy-$fileName")
      }

      val cache = MediaPipeClassifierCache<FakeClassifier> { it.close() }
      val createCounts = mutableMapOf<String, Int>()

      val ensureWithCache: (MediaPipeModelSpec) -> FakeClassifier = { spec ->
        val file = File(tempDir, spec.fileName)
        val stamp = MediaPipeMealInputAssistSupport.readFileStamp(file)
        cache.getIfFresh(spec.id, stamp) ?: run {
          if (!file.exists()) {
            throw FileNotFoundException(MediaPipeMealInputAssistSupport.buildModelMissingReason(file.absolutePath))
          }
          createCounts[spec.id] = (createCounts[spec.id] ?: 0) + 1
          val created = FakeClassifier(spec.id)
          cache.put(spec.id, created, stamp)
          created
        }
      }

      val prewarmReport = MediaPipeMealInputAssistSupport.runPrewarmModels(
        modelIds = null,
        ensureClassifier = ensureWithCache,
      )

      assertEquals(4, prewarmReport.statuses.size)
      assertTrue(prewarmReport.statuses[MODEL_ID_COOKING_METHOD_9CLASS] is MediaPipePrewarmModelOutcome.Ready)
      assertTrue(prewarmReport.statuses[MODEL_ID_UNIVERSAL_DINING_23CLASS] is MediaPipePrewarmModelOutcome.Ready)
      assertTrue(prewarmReport.statuses[MODEL_ID_PERSONAL_MAIN_DISH] is MediaPipePrewarmModelOutcome.Ready)

      val sidePrewarm = prewarmReport.statuses[MODEL_ID_PERSONAL_SIDE_DISH] as MediaPipePrewarmModelOutcome.Unavailable
      assertEquals("E_MODEL_MISSING", sidePrewarm.errorCode)

      assertEquals(1, createCounts[MODEL_ID_COOKING_METHOD_9CLASS])
      assertEquals(1, createCounts[MODEL_ID_UNIVERSAL_DINING_23CLASS])
      assertEquals(1, createCounts[MODEL_ID_PERSONAL_MAIN_DISH])
      assertNull(createCounts[MODEL_ID_PERSONAL_SIDE_DISH])

      // Now run batch inference; none of the 3 prewarmed models should be recreated
      val batchReport = MediaPipeMealInputAssistSupport.runBatchModelClassification(
        modelIds = ALL_SUPPORTED_MEDIAPIPE_MODEL_IDS,
        ensureClassifier = ensureWithCache,
        classify = { classifier ->
          listOf(MediaPipeCategoryPayload(label = "sample_${classifier.id}", score = 0.75))
        },
      )

      assertEquals(1, createCounts[MODEL_ID_COOKING_METHOD_9CLASS])
      assertEquals(1, createCounts[MODEL_ID_UNIVERSAL_DINING_23CLASS])
      assertEquals(1, createCounts[MODEL_ID_PERSONAL_MAIN_DISH])

      val cookingResult = batchReport.outcomes[MODEL_ID_COOKING_METHOD_9CLASS] as? MediaPipeBatchModelOutcome.Success
      assertNotNull(cookingResult)
      assertEquals("sample_cooking_method_9class", cookingResult?.categories?.firstOrNull()?.label)

      val sideResult = batchReport.outcomes[MODEL_ID_PERSONAL_SIDE_DISH] as? MediaPipeBatchModelOutcome.Failure
      assertEquals("E_MODEL_MISSING", sideResult?.errorCode)

      cache.clear()
    } finally {
      tempDir.deleteRecursively()
    }
  }
}
