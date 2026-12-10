package com.tahosook.diningmemory

import android.content.Context
import java.io.File
import java.io.FileInputStream
import java.io.FileNotFoundException
import java.io.IOException
import java.io.InputStream
import java.net.URI
import java.net.URISyntaxException
import java.security.MessageDigest
import kotlin.math.max
import kotlin.math.min

internal const val MEDIAPIPE_DEFAULT_MODEL_DIR = "ai-models"
internal const val MEDIAPIPE_DEFAULT_MODEL_FILE_NAME = "meal-input-assist.task"
internal const val MEDIAPIPE_DEFAULT_MODEL_RELATIVE_PATH = "$MEDIAPIPE_DEFAULT_MODEL_DIR/$MEDIAPIPE_DEFAULT_MODEL_FILE_NAME"
internal const val MEDIAPIPE_MEAL_INPUT_ASSIST_MODEL_ASSET_PATH = "mediapipe/meal-input-assist.task"
internal const val MEDIAPIPE_MEAL_INPUT_ASSIST_CLASSIFIER_NAME = "mediapipe-image-classifier"

internal const val MODEL_ID_COOKING_METHOD_9CLASS = "cooking_method_9class"
internal const val MODEL_ID_UNIVERSAL_DINING_23CLASS = "universal_dining_23class"
internal const val MODEL_ID_PERSONAL_MULTILABEL_44TAG = "personal_multilabel_44tag"
internal const val MODEL_ID_PERSONAL_MAIN_DISH = "personal_main_dish"
internal const val MODEL_ID_PERSONAL_SIDE_DISH = "personal_side_dish"

internal val ALL_SUPPORTED_MEDIAPIPE_MODEL_IDS = listOf(
  MODEL_ID_COOKING_METHOD_9CLASS,
  MODEL_ID_UNIVERSAL_DINING_23CLASS,
  MODEL_ID_PERSONAL_MAIN_DISH,
  MODEL_ID_PERSONAL_SIDE_DISH,
)

internal data class MediaPipeModelSpec(
  val id: String,
  val fileName: String,
  val assetPath: String,
)

internal val SUPPORTED_MODEL_SPECS = mapOf(
  MODEL_ID_COOKING_METHOD_9CLASS to MediaPipeModelSpec(
    id = MODEL_ID_COOKING_METHOD_9CLASS,
    fileName = "meal-input-assist.task",
    assetPath = "mediapipe/meal-input-assist.task",
  ),
  MODEL_ID_UNIVERSAL_DINING_23CLASS to MediaPipeModelSpec(
    id = MODEL_ID_UNIVERSAL_DINING_23CLASS,
    fileName = "universal_dining_23class.task",
    assetPath = "mediapipe/universal_dining_23class.task",
  ),
  MODEL_ID_PERSONAL_MAIN_DISH to MediaPipeModelSpec(
    id = MODEL_ID_PERSONAL_MAIN_DISH,
    fileName = "personal_main_dish.task",
    assetPath = "mediapipe/personal_main_dish.task",
  ),
  MODEL_ID_PERSONAL_SIDE_DISH to MediaPipeModelSpec(
    id = MODEL_ID_PERSONAL_SIDE_DISH,
    fileName = "personal_side_dish.task",
    assetPath = "mediapipe/personal_side_dish.task",
  ),
)

private const val MODEL_MISSING_REASON_PREFIX = "MediaPipe meal input assist model file が見つかりません: "
private const val MODEL_LOAD_FAILED_REASON_PREFIX = "MediaPipe meal input assist model file を読み込めませんでした: "
private const val CLASSIFIER_INIT_FAILED_REASON_PREFIX = "MediaPipe static-image classifier を初期化できませんでした: "
private const val INVALID_PHOTO_URI_REASON_PREFIX = "MediaPipe static-image classifier は file:// または absolute path だけを受け付けます: "
private const val INVALID_FILE_PATH_REASON_PREFIX = "file:// または absolute path だけを受け付けます: "
private const val FILE_NOT_FOUND_REASON_PREFIX = "ファイルが見つかりません: "
private const val PHOTO_MISSING_REASON_PREFIX = "MediaPipe static-image classifier が参照する photo が見つかりません: "
private const val PHOTO_DECODE_FAILED_REASON_PREFIX = "MediaPipe static-image classifier 用に photo を decode できませんでした: "
private const val CLASSIFICATION_FAILED_REASON_PREFIX = "MediaPipe static-image classification に失敗しました: "

internal data class MediaPipeCategoryPayload(
  val label: String,
  val score: Double? = null,
  val index: Int? = null,
  val displayName: String? = null,
)

internal data class MediaPipeModelFileStamp(
  val exists: Boolean,
  val length: Long,
  val lastModified: Long,
)

internal data class MediaPipeCachedClassifierEntry<T>(
  val classifier: T,
  val fileStamp: MediaPipeModelFileStamp,
)

internal class MediaPipeClassifierCache<T>(
  private val closer: (T) -> Unit,
) {
  private val entries = LinkedHashMap<String, MediaPipeCachedClassifierEntry<T>>()

  @Synchronized
  fun getIfFresh(modelId: String, currentStamp: MediaPipeModelFileStamp): T? {
    val existing = entries[modelId] ?: return null
    if (currentStamp.exists && existing.fileStamp == currentStamp) {
      return existing.classifier
    }
    entries.remove(modelId)
    safeClose(existing.classifier)
    return null
  }

  @Synchronized
  fun put(modelId: String, classifier: T, fileStamp: MediaPipeModelFileStamp) {
    val previous = entries.put(modelId, MediaPipeCachedClassifierEntry(classifier, fileStamp))
    if (previous != null && previous.classifier !== classifier) {
      safeClose(previous.classifier)
    }
  }

  @Synchronized
  fun clear() {
    val snapshot = entries.values.toList()
    entries.clear()
    snapshot.forEach { entry ->
      safeClose(entry.classifier)
    }
  }

  @Synchronized
  fun size(): Int = entries.size

  @Synchronized
  fun cachedModelIds(): Set<String> = entries.keys.toSet()

  private fun safeClose(classifier: T) {
    try {
      closer(classifier)
    } catch (_: Exception) {
      // Ignore close errors so remaining cached classifiers are still released safely.
    }
  }
}

internal sealed class MediaPipeBatchModelOutcome {
  data class Success(
    val modelId: String,
    val resolvedSpecId: String,
    val latencyMs: Double,
    val categories: List<MediaPipeCategoryPayload>,
  ) : MediaPipeBatchModelOutcome()

  data class Failure(
    val modelId: String,
    val errorCode: String,
    val errorMessage: String,
    val latencyMs: Double,
  ) : MediaPipeBatchModelOutcome()
}

internal data class MediaPipeBatchClassificationReport(
  val totalLatencyMs: Double,
  val outcomes: Map<String, MediaPipeBatchModelOutcome>,
)

internal sealed class MediaPipePrewarmModelOutcome {
  data class Ready(
    val modelId: String,
    val resolvedSpecId: String,
    val latencyMs: Double,
  ) : MediaPipePrewarmModelOutcome()

  data class Unavailable(
    val modelId: String,
    val errorCode: String,
    val reason: String,
    val latencyMs: Double,
  ) : MediaPipePrewarmModelOutcome()
}

internal data class MediaPipePrewarmReport(
  val totalLatencyMs: Double,
  val statuses: Map<String, MediaPipePrewarmModelOutcome>,
)

internal object MediaPipeMealInputAssistSupport {
  fun resolveModelSpec(modelId: String?): MediaPipeModelSpec? {
    if (modelId.isNullOrBlank()) {
      return SUPPORTED_MODEL_SPECS[MODEL_ID_COOKING_METHOD_9CLASS]
    }
    val trimmed = modelId.trim()
    if (trimmed == "universal_scene_7class") {
      return SUPPORTED_MODEL_SPECS[MODEL_ID_UNIVERSAL_DINING_23CLASS]
    }
    if (trimmed == "personal_household_8class" || trimmed == MODEL_ID_PERSONAL_MULTILABEL_44TAG) {
      return SUPPORTED_MODEL_SPECS[MODEL_ID_PERSONAL_MAIN_DISH]
    }
    return SUPPORTED_MODEL_SPECS[trimmed]
  }

  fun buildModelMissingReason(modelPath: String = MEDIAPIPE_DEFAULT_MODEL_RELATIVE_PATH): String {

    return "$MODEL_MISSING_REASON_PREFIX$modelPath"
  }

  fun buildModelLoadFailedReason(message: String): String {
    return "$MODEL_LOAD_FAILED_REASON_PREFIX$message"
  }

  fun buildClassifierInitFailedReason(message: String): String {
    return "$CLASSIFIER_INIT_FAILED_REASON_PREFIX$message"
  }

  fun buildInvalidPhotoUriReason(photoUri: String): String {
    return "$INVALID_PHOTO_URI_REASON_PREFIX$photoUri"
  }

  fun buildInvalidFilePathReason(filePathOrUri: String): String {
    return "$INVALID_FILE_PATH_REASON_PREFIX$filePathOrUri"
  }

  fun buildFileNotFoundReason(filePath: String): String {
    return "$FILE_NOT_FOUND_REASON_PREFIX$filePath"
  }

  fun buildPhotoMissingReason(photoPath: String): String {
    return "$PHOTO_MISSING_REASON_PREFIX$photoPath"
  }

  fun buildPhotoDecodeFailedReason(photoPath: String): String {
    return "$PHOTO_DECODE_FAILED_REASON_PREFIX$photoPath"
  }

  fun buildClassificationFailedReason(message: String): String {
    return "$CLASSIFICATION_FAILED_REASON_PREFIX$message"
  }

  fun resolveDefaultModelFile(context: Context): File {
    return resolveDefaultModelFile(context.filesDir)
  }

  fun resolveDefaultModelFile(baseDir: File): File {
    return File(File(baseDir, MEDIAPIPE_DEFAULT_MODEL_DIR), MEDIAPIPE_DEFAULT_MODEL_FILE_NAME)
  }

  fun resolveModelFile(context: Context, spec: MediaPipeModelSpec): File {
    return resolveModelFile(context.filesDir, spec)
  }

  fun resolveModelFile(baseDir: File, spec: MediaPipeModelSpec): File {
    return File(File(baseDir, MEDIAPIPE_DEFAULT_MODEL_DIR), spec.fileName)
  }


  fun copyAssetStreamToTargetFile(input: InputStream, targetFile: File): Boolean {
    val parent = targetFile.parentFile ?: return false
    if (!parent.exists() && !parent.mkdirs()) {
      return false
    }
    val tempFile = File(parent, "${targetFile.name}.asset-copy-${System.nanoTime()}")
    var success = false
    return try {
      tempFile.outputStream().use { output ->
        input.copyTo(output)
      }
      if (tempFile.exists() && tempFile.length() > 0L) {
        success = try {
          java.nio.file.Files.move(
            tempFile.toPath(),
            targetFile.toPath(),
            java.nio.file.StandardCopyOption.ATOMIC_MOVE,
            java.nio.file.StandardCopyOption.REPLACE_EXISTING,
          )
          true
        } catch (_: java.nio.file.AtomicMoveNotSupportedException) {
          try {
            java.nio.file.Files.move(
              tempFile.toPath(),
              targetFile.toPath(),
              java.nio.file.StandardCopyOption.REPLACE_EXISTING,
            )
            true
          } catch (_: Exception) {
            false
          }
        } catch (_: Exception) {
          false
        }
        success
      } else {
        false
      }
    } catch (_: Exception) {
      false
    } finally {
      if (!success && tempFile.exists()) {
        tempFile.delete()
      }
    }
  }

  fun copyBundledModelAssetIfAvailable(
    context: Context,
    targetFile: File,
    assetPath: String = MEDIAPIPE_MEAL_INPUT_ASSIST_MODEL_ASSET_PATH,
  ): Boolean {
    if (targetFile.exists() && targetFile.isFile && targetFile.length() > 0L) {
      return true
    }

    return try {
      context.assets.open(assetPath).use { input ->
        copyAssetStreamToTargetFile(input, targetFile)
      }
    } catch (_: FileNotFoundException) {
      false
    } catch (_: IOException) {
      false
    }
  }

  fun resolveLocalFilePath(pathOrUri: String?): String? {
    if (pathOrUri.isNullOrBlank()) {
      return null
    }

    val trimmed = pathOrUri.trim()
    if (trimmed.startsWith(File.separator)) {
      return trimmed
    }

    val parsedUri = try {
      URI(trimmed)
    } catch (_: IllegalArgumentException) {
      return null
    } catch (_: URISyntaxException) {
      return null
    }

    return if (parsedUri.scheme == "file") {
      parsedUri.path?.takeIf { path ->
        path.isNotBlank() && path.startsWith(File.separator)
      }
    } else {
      null
    }
  }

  fun resolveLocalPhotoPath(photoUri: String): String? = resolveLocalFilePath(photoUri)

  fun computeSha256(file: File): String {
    val digest = MessageDigest.getInstance("SHA-256")
    val buffer = ByteArray(8192)
    FileInputStream(file).use { fis ->
      var bytesRead: Int
      while (fis.read(buffer).also { bytesRead = it } != -1) {
        digest.update(buffer, 0, bytesRead)
      }
    }
    val hashBytes = digest.digest()
    return hashBytes.joinToString("") { "%02x".format(it) }
  }

  fun sanitizeCategories(categories: List<MediaPipeCategoryPayload>): List<MediaPipeCategoryPayload> {
    return categories.mapNotNull { category ->
      val label = category.label.trim()
      if (label.isEmpty()) {
        return@mapNotNull null
      }

      val normalizedScore = category.score?.takeUnless { score -> score.isNaN() }?.let { score ->
        min(1.0, max(0.0, score))
      }
      val normalizedDisplayName = category.displayName?.trim()?.ifBlank { null }

      MediaPipeCategoryPayload(
        label = label,
        score = normalizedScore,
        index = category.index,
        displayName = normalizedDisplayName,
      )
    }
  }

  fun readFileStamp(file: File): MediaPipeModelFileStamp {
    if (!file.exists() || !file.isFile) {
      return MediaPipeModelFileStamp(exists = false, length = -1L, lastModified = -1L)
    }
    return MediaPipeModelFileStamp(
      exists = true,
      length = file.length(),
      lastModified = file.lastModified(),
    )
  }

  fun normalizeBatchModelIds(rawModelIds: List<String?>?): List<String> {
    if (rawModelIds == null) {
      return emptyList()
    }
    val seen = LinkedHashSet<String>()
    for (rawId in rawModelIds) {
      val trimmed = rawId?.trim().orEmpty()
      if (trimmed.isNotEmpty()) {
        seen.add(trimmed)
      }
    }
    return seen.toList()
  }

  fun resolvePrewarmModelIds(rawModelIds: List<String?>?): List<String> {
    val normalized = normalizeBatchModelIds(rawModelIds)
    return if (normalized.isEmpty()) ALL_SUPPORTED_MEDIAPIPE_MODEL_IDS else normalized
  }

  private fun elapsedMs(startedNs: Long, nowNs: Long = System.nanoTime()): Double {
    return max(0.0, (nowNs - startedNs) / 1_000_000.0)
  }

  fun <C> runBatchModelClassification(
    modelIds: List<String?>?,
    ensureClassifier: (MediaPipeModelSpec) -> C,
    classify: (C) -> List<MediaPipeCategoryPayload>,
    resolveMissingModelPath: (MediaPipeModelSpec) -> String = { spec ->
      "$MEDIAPIPE_DEFAULT_MODEL_DIR/${spec.fileName}"
    },
  ): MediaPipeBatchClassificationReport {
    val normalizedIds = normalizeBatchModelIds(modelIds)
    if (normalizedIds.isEmpty()) {
      return MediaPipeBatchClassificationReport(
        totalLatencyMs = 0.0,
        outcomes = emptyMap(),
      )
    }

    val batchStartNs = System.nanoTime()
    val outcomes = LinkedHashMap<String, MediaPipeBatchModelOutcome>()

    for (modelId in normalizedIds) {
      val modelStartNs = System.nanoTime()
      val spec = resolveModelSpec(modelId)
      if (spec == null) {
        outcomes[modelId] = MediaPipeBatchModelOutcome.Failure(
          modelId = modelId,
          errorCode = "E_INVALID_MODEL_ID",
          errorMessage = "Unknown MediaPipe model ID: $modelId",
          latencyMs = elapsedMs(modelStartNs),
        )
        continue
      }

      val classifier = try {
        ensureClassifier(spec)
      } catch (error: FileNotFoundException) {
        outcomes[modelId] = MediaPipeBatchModelOutcome.Failure(
          modelId = modelId,
          errorCode = "E_MODEL_MISSING",
          errorMessage = error.message ?: buildModelMissingReason(resolveMissingModelPath(spec)),
          latencyMs = elapsedMs(modelStartNs),
        )
        continue
      } catch (error: IOException) {
        outcomes[modelId] = MediaPipeBatchModelOutcome.Failure(
          modelId = modelId,
          errorCode = "E_MODEL_LOAD_FAILED",
          errorMessage = error.message ?: buildModelLoadFailedReason(error.javaClass.simpleName),
          latencyMs = elapsedMs(modelStartNs),
        )
        continue
      } catch (error: Exception) {
        outcomes[modelId] = MediaPipeBatchModelOutcome.Failure(
          modelId = modelId,
          errorCode = "E_CLASSIFIER_INIT_FAILED",
          errorMessage = error.message ?: buildClassifierInitFailedReason(error.javaClass.simpleName),
          latencyMs = elapsedMs(modelStartNs),
        )
        continue
      }

      val categories = try {
        sanitizeCategories(classify(classifier))
      } catch (error: Exception) {
        outcomes[modelId] = MediaPipeBatchModelOutcome.Failure(
          modelId = modelId,
          errorCode = "E_CLASSIFICATION_FAILED",
          errorMessage = buildClassificationFailedReason(error.message ?: error.javaClass.simpleName),
          latencyMs = elapsedMs(modelStartNs),
        )
        continue
      }

      outcomes[modelId] = MediaPipeBatchModelOutcome.Success(
        modelId = modelId,
        resolvedSpecId = spec.id,
        latencyMs = elapsedMs(modelStartNs),
        categories = categories,
      )
    }

    return MediaPipeBatchClassificationReport(
      totalLatencyMs = elapsedMs(batchStartNs),
      outcomes = outcomes,
    )
  }

  fun runPrewarmModels(
    modelIds: List<String?>?,
    ensureClassifier: (MediaPipeModelSpec) -> Any?,
    resolveMissingModelPath: (MediaPipeModelSpec) -> String = { spec ->
      "$MEDIAPIPE_DEFAULT_MODEL_DIR/${spec.fileName}"
    },
  ): MediaPipePrewarmReport {
    val targetIds = resolvePrewarmModelIds(modelIds)
    val totalStartNs = System.nanoTime()
    val statuses = LinkedHashMap<String, MediaPipePrewarmModelOutcome>()

    for (modelId in targetIds) {
      val modelStartNs = System.nanoTime()
      val spec = resolveModelSpec(modelId)
      if (spec == null) {
        statuses[modelId] = MediaPipePrewarmModelOutcome.Unavailable(
          modelId = modelId,
          errorCode = "E_INVALID_MODEL_ID",
          reason = "Unknown MediaPipe model ID: $modelId",
          latencyMs = elapsedMs(modelStartNs),
        )
        continue
      }

      try {
        ensureClassifier(spec)
        statuses[modelId] = MediaPipePrewarmModelOutcome.Ready(
          modelId = modelId,
          resolvedSpecId = spec.id,
          latencyMs = elapsedMs(modelStartNs),
        )
      } catch (error: FileNotFoundException) {
        statuses[modelId] = MediaPipePrewarmModelOutcome.Unavailable(
          modelId = modelId,
          errorCode = "E_MODEL_MISSING",
          reason = error.message ?: buildModelMissingReason(resolveMissingModelPath(spec)),
          latencyMs = elapsedMs(modelStartNs),
        )
      } catch (error: IOException) {
        statuses[modelId] = MediaPipePrewarmModelOutcome.Unavailable(
          modelId = modelId,
          errorCode = "E_MODEL_LOAD_FAILED",
          reason = error.message ?: buildModelLoadFailedReason(error.javaClass.simpleName),
          latencyMs = elapsedMs(modelStartNs),
        )
      } catch (error: Exception) {
        statuses[modelId] = MediaPipePrewarmModelOutcome.Unavailable(
          modelId = modelId,
          errorCode = "E_CLASSIFIER_INIT_FAILED",
          reason = error.message ?: buildClassifierInitFailedReason(error.javaClass.simpleName),
          latencyMs = elapsedMs(modelStartNs),
        )
      }
    }

    return MediaPipePrewarmReport(
      totalLatencyMs = elapsedMs(totalStartNs),
      statuses = statuses,
    )
  }
}
