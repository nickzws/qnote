package app.qingji.notessaf

import android.Manifest
import android.app.Activity
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.MediaStore
import android.util.Base64
import androidx.activity.result.ActivityResult
import androidx.documentfile.provider.DocumentFile
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import org.json.JSONArray
import java.io.ByteArrayOutputStream
import java.util.zip.Inflater
import kotlin.concurrent.thread

@InvokeArg class PathArgs { var root: String = ""; var folder: String = ""; var path: String = ""; var asset: String = ""; var content: String = ""; var name: String = ""; var data: String = ""; var expectedRevision: String = "" }
@InvokeArg class NotifySyncArgs { var title: String = ""; var body: String = ""; var ongoing: Boolean = false; var progress: Int = 0; var max: Int = 0 }

// 全应用统一：QNote笔记只用 .qn，Markdown 笔记为 .md。
private val NOTE_EXTENSIONS = listOf(".qn", ".md")
private val QINGJI_EXTENSIONS = setOf("qn")

@TauriPlugin
class NotesSafPlugin(private val activity: Activity) : Plugin(activity) {
    @Command fun pick(invoke: Invoke) {
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).addFlags(
            Intent.FLAG_GRANT_READ_URI_PERMISSION or
                Intent.FLAG_GRANT_WRITE_URI_PERMISSION or
                Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION)
        startActivityForResult(invoke, intent, "directoryResult")
    }
    @ActivityCallback fun directoryResult(invoke: Invoke, result: ActivityResult) {
        val uri = result.data?.data
        if (result.resultCode != Activity.RESULT_OK || uri == null) { invoke.resolve(JSObject().put("uri", "")); return }
        try {
            val rwFlags = Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
            try {
                activity.contentResolver.takePersistableUriPermission(uri, rwFlags)
            } catch (_: SecurityException) {
                activity.contentResolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            invoke.resolve(JSObject().put("uri", uri.toString()))
        } catch (e: Exception) { invoke.reject("无法保存文件夹访问权限：${e.message}") }
    }
    private fun ensureDirectory(root: String, relativeDir: String): DocumentFile {
        var current = DocumentFile.fromTreeUri(activity, Uri.parse(root)) ?: throw Exception("文件夹权限已失效")
        if (relativeDir.isNotEmpty()) {
            for (part in relativeDir.split('/')) {
                if (part.isEmpty() || part == "." || part == "..") throw Exception("无效的文件夹路径")
                val existing = current.findFile(part)
                current = when {
                    existing != null && existing.isDirectory -> existing
                    existing != null -> throw Exception("同名文件已存在：$part")
                    else -> current.createDirectory(part) ?: throw Exception("无法创建文件夹：$part")
                }
            }
        }
        return current
    }
    private fun document(root: String, relative: String): DocumentFile {
        var current = DocumentFile.fromTreeUri(activity, Uri.parse(root)) ?: throw Exception("文件夹权限已失效")
        if (relative.isNotEmpty()) for (part in relative.split('/')) {
            if (part.isEmpty() || part == "." || part == "..") throw Exception("无效的文件路径")
            current = current.findFile(part) ?: throw Exception("找不到文件：$relative")
        }
        return current
    }
    private val writeLocks = java.util.concurrent.ConcurrentHashMap<String, Any>()
    private fun lockFor(key: String): Any = writeLocks.getOrPut(key) { Any() }
    private fun revisionOf(file: DocumentFile): String =
        "android-${file.lastModified()}-${file.length()}"
    private fun readBytes(file: DocumentFile): ByteArray =
        activity.contentResolver.openInputStream(file.uri)?.use { it.readBytes() }
            ?: throw Exception("无法读取文件：${file.name}")
    private fun writeBytes(file: DocumentFile, bytes: ByteArray) {
        val resolver = activity.contentResolver
        // 少数 SAF 提供方不支持 rwt（截断+读写），逐级回退，任何一个成功即可
        val stream = (try {
            resolver.openOutputStream(file.uri, "rwt")
        } catch (_: Exception) {
            null
        }) ?: (try {
            resolver.openOutputStream(file.uri, "wt")
        } catch (_: Exception) {
            null
        }) ?: (try {
            resolver.openOutputStream(file.uri, "w")
        } catch (_: Exception) {
            null
        }) ?: throw Exception("无法写入文件：${file.name}")
        stream.use { out ->
            out.write(bytes)
            out.flush()
        }
    }
    private fun verifyBytes(file: DocumentFile, bytes: ByteArray) {
        val actual = readBytes(file)
        if (!actual.contentEquals(bytes)) {
            throw Exception("写入校验失败：${file.name}")
        }
    }

    private fun notesIn(directory: DocumentFile, folder: String): Pair<JSONArray, JSONArray> {
        val folders = JSONArray(); val notes = JSONArray()
        val children = directory.listFiles().sortedBy { it.name ?: "" }
        for (child in children) {
            val name = child.name ?: continue
            if (name.startsWith(".") || name == "assets" || name == "subpages") continue
            val relative = if (folder.isEmpty()) name else "$folder/$name"
            if (child.isDirectory) folders.put(relative)
            else if (child.isFile && NOTE_EXTENSIONS.any { name.endsWith(it) }) {
                val ext = name.substringAfterLast('.')
                val format = if (ext in QINGJI_EXTENSIONS) "qingji" else "md"
                notes.put(
                    JSObject()
                        .put("path", relative)
                        .put("name", name.substringBeforeLast('.'))
                        .put("folder", folder)
                        .put("format", format)
                        .put("modifiedMs", child.lastModified())
                )
            }
        }
        return Pair(folders, notes)
    }
    private fun execute(invoke: Invoke, action: () -> JSObject) {
        thread {
            try { val result = action(); activity.runOnUiThread { invoke.resolve(result) } }
            catch (e: Exception) { activity.runOnUiThread { invoke.reject("无法读取笔记：${e.message}") } }
        }
    }
    @Command fun listDirectory(invoke: Invoke) {
        val args = invoke.parseArgs(PathArgs::class.java)
        execute(invoke) { val (folders, notes) = notesIn(document(args.root, args.folder), args.folder); JSObject().put("folders", folders).put("notes", notes) }
    }
    @Command fun listNotes(invoke: Invoke) {
        val args = invoke.parseArgs(PathArgs::class.java)
        execute(invoke) {
            val result = JSONArray()
            fun walk(folder: String) {
                val (folders, notes) = notesIn(document(args.root, folder), folder)
                for (i in 0 until notes.length()) result.put(notes.get(i))
                for (i in 0 until folders.length()) walk(folders.getString(i))
            }
            walk(""); JSObject().put("notes", result)
        }
    }
    private fun decodeQjn2IfNeeded(raw: ByteArray): String {
        if (raw.size >= 8 && raw[0] == 'Q'.code.toByte() && raw[1] == 'J'.code.toByte() && raw[2] == 'N'.code.toByte() && raw[3] == '2'.code.toByte()) {
            val flags = raw[5].toInt() and 0xFF
            val headerLen = ((raw[6].toInt() and 0xFF) shl 8) or (raw[7].toInt() and 0xFF)
            val payloadOffset = 8 + headerLen
            if (payloadOffset > raw.size) throw Exception("信封格式损坏")
            if (flags == 0x01) {
                val inflater = Inflater(true)
                try {
                    inflater.setInput(raw, payloadOffset, raw.size - payloadOffset)
                    val out = ByteArrayOutputStream()
                    val buf = ByteArray(4096)
                    while (!inflater.finished()) {
                        val n = inflater.inflate(buf)
                        if (n <= 0) break
                        out.write(buf, 0, n)
                    }
                    return out.toString("UTF-8")
                } finally {
                    inflater.end()
                }
            }
            if ((flags and 0x02) != 0) {
                throw Exception("VAULT_LOCKED: 该笔记已启用 L2 端到端加密")
            }
        }
        return String(raw, Charsets.UTF_8)
    }

    @Command fun readNote(invoke: Invoke) {
        val args = invoke.parseArgs(PathArgs::class.java)
        execute(invoke) {
            val file = document(args.root, args.path)
            if (!file.isFile) throw Exception("所选项目不是文件")
            val raw = activity.contentResolver.openInputStream(file.uri)?.use { it.readBytes() } ?: throw Exception("无法打开文件")
            val content = decodeQjn2IfNeeded(raw)
            JSObject().put("content", content).put("revision", "android-${file.lastModified()}-${raw.size}")
        }
    }
    @Command fun readAsset(invoke: Invoke) {
        val args = invoke.parseArgs(PathArgs::class.java)
        execute(invoke) {
            val asset = Uri.decode(args.asset)
            if (asset.startsWith("/") || asset.contains("://")) throw Exception("仅支持笔记库内的相对路径附件")
            val parts = args.path.split('/').dropLast(1).toMutableList()
            for (part in asset.split('/')) when (part) {
                "", "." -> Unit
                ".." -> if (parts.isEmpty()) throw Exception("图片不在笔记库中") else parts.removeAt(parts.lastIndex)
                else -> parts.add(part)
            }
            val mime = when (parts.lastOrNull()?.substringAfterLast('.', "")?.lowercase()) {
                "png" -> "image/png"; "jpg", "jpeg" -> "image/jpeg"; "gif" -> "image/gif"; "webp" -> "image/webp"; else -> throw Exception("不支持的图片格式")
            }
            val file = document(args.root, parts.joinToString("/"))
            val output = java.io.ByteArrayOutputStream()
            activity.contentResolver.openInputStream(file.uri)?.use { stream ->
                val buffer = ByteArray(8192)
                while (true) { val n = stream.read(buffer); if (n < 0) break; if (output.size() + n > 16 * 1024 * 1024) throw Exception("图片超过 16 MB"); output.write(buffer, 0, n) }
            } ?: throw Exception("无法打开图片")
            JSObject().put("data", "data:$mime;base64,${Base64.encodeToString(output.toByteArray(), Base64.NO_WRAP)}")
        }
    }
    @Command fun createDirectory(invoke: Invoke) {
        val args = invoke.parseArgs(PathArgs::class.java)
        execute(invoke) {
            val target = if (args.folder.isEmpty()) args.name else "${args.folder}/${args.name}"
            ensureDirectory(args.root, target)
            JSObject().put("path", target)
        }
    }
    @Command fun writeNote(invoke: Invoke) {
        val args = invoke.parseArgs(PathArgs::class.java)
        execute(invoke) {
            val cleanPath = args.path.trimStart('/')
            val parts = cleanPath.split('/').filter { it.isNotEmpty() }
            if (parts.isEmpty() || parts.any { it == "." || it == ".." }) throw Exception("无效的文件路径")
            val fileName = parts.last()
            val parentDir = parts.dropLast(1).joinToString("/")
            val dir = ensureDirectory(args.root, parentDir)
            // Android SAF 对部分后缀会自动追加扩展名，因此 .qn 与 .md 统一使用 application/octet-stream 以保留精确文件名。
            val mime = "application/octet-stream"
            val bytes = args.content.toByteArray(Charsets.UTF_8)
            val lockKey = "${args.root}::$cleanPath"
            synchronized(lockFor(lockKey)) {
                val existing = dir.findFile(fileName)
                if (existing != null && !existing.isFile) throw Exception("同名文件夹已存在：$fileName")
                // 保存前做一次 CAS：文件已被同步/其他端改过时，拒绝覆盖，交由前端保留冲突副本
                val expected = args.expectedRevision.trim()
                if (expected.isNotEmpty() && existing != null) {
                    val current = revisionOf(existing)
                    if (current != expected) throw Exception("REVISION_CONFLICT|$current")
                }
                // 先写临时文件并校验，成功后再替换，避免中途失败把原文件截断
                val tmpName = ".$fileName.qingji-tmp"
                dir.findFile(tmpName)?.takeIf { it.isFile }?.delete()
                val tmp = dir.createFile("application/octet-stream", tmpName)
                    ?: throw Exception("无法创建临时文件：$fileName")
                try {
                    writeBytes(tmp, bytes)
                    verifyBytes(tmp, bytes)
                } catch (e: Exception) {
                    tmp.delete()
                    throw e
                }
                var finalFile: DocumentFile? = null
                val replaced = try {
                    if (existing != null) existing.delete()
                    tmp.renameTo(fileName)
                } catch (_: Exception) {
                    false
                }
                if (replaced) {
                    finalFile = dir.findFile(fileName)
                }
                if (finalFile == null) {
                    // 某些 SAF 提供方不支持 rename：回退为直接写入，并在写后校验
                    finalFile = dir.findFile(fileName)
                        ?: dir.createFile(mime, fileName)
                        ?: throw Exception("无法创建文件（请确认目录有写入权限）：$fileName")
                    writeBytes(finalFile, bytes)
                    verifyBytes(finalFile, bytes)
                    tmp.delete()
                }
                JSObject().put("path", cleanPath).put("revision", revisionOf(finalFile))
            }
        }
    }
    @Volatile private var pendingImageRoot: String = ""
    @Volatile private var pendingImageNotePath: String = ""

    @Command fun pickAndImportImage(invoke: Invoke) {
        val args = invoke.parseArgs(PathArgs::class.java)
        pendingImageRoot = args.root
        pendingImageNotePath = args.path
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "image/*"
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        startActivityForResult(invoke, intent, "imagePickResult")
    }

    @ActivityCallback fun imagePickResult(invoke: Invoke, result: ActivityResult) {
        val uri = result.data?.data
        if (result.resultCode != Activity.RESULT_OK || uri == null) {
            invoke.resolve(JSObject().put("src", ""))
            return
        }
        val root = pendingImageRoot
        val notePath = pendingImageNotePath
        execute(invoke) {
            val mime = activity.contentResolver.getType(uri)?.lowercase() ?: "image/jpeg"
            val ext = when {
                mime.contains("png") -> "png"
                mime.contains("webp") -> "webp"
                mime.contains("gif") -> "gif"
                else -> "jpg"
            }
            val bytes = ByteArrayOutputStream()
            activity.contentResolver.openInputStream(uri)?.use { stream ->
                val buf = ByteArray(8192)
                while (true) {
                    val n = stream.read(buf)
                    if (n < 0) break
                    if (bytes.size() + n > 16 * 1024 * 1024) throw Exception("图片超过 16 MB")
                    bytes.write(buf, 0, n)
                }
            } ?: throw Exception("无法读取所选图片")

            val noteParent = notePath.trimStart('/').substringBeforeLast('/', "")
            val assetsDirRel = if (noteParent.isEmpty()) "assets" else "$noteParent/assets"
            val assetsDir = ensureDirectory(root, assetsDirRel)
            val fileName = "img-${System.currentTimeMillis()}-${(1000..9999).random()}.$ext"
            val target = assetsDir.createFile(mime, fileName) ?: throw Exception("无法在笔记库中保存图片")
            activity.contentResolver.openOutputStream(target.uri, "wt")?.use { out ->
                out.write(bytes.toByteArray())
                out.flush()
            } ?: throw Exception("写入图片失败")
            JSObject().put("src", "assets/$fileName")
        }
    }

    @Command fun listAssets(invoke: Invoke) {
        val args = invoke.parseArgs(PathArgs::class.java)
        execute(invoke) {
            val assets = JSONArray()
            val imageExts = setOf("png", "jpg", "jpeg", "webp", "gif", "svg", "bmp", "avif")
            fun walk(dir: DocumentFile, prefix: String, inAssets: Boolean) {
                for (child in dir.listFiles()) {
                    val name = child.name ?: continue
                    if (name.startsWith(".")) continue
                    val rel = if (prefix.isEmpty()) name else "$prefix/$name"
                    if (child.isDirectory) {
                        walk(child, rel, inAssets || name.equals("assets", ignoreCase = true))
                    } else if (inAssets && child.isFile) {
                        val ext = name.substringAfterLast('.', "").lowercase()
                        if (ext in imageExts) {
                            assets.put(
                                JSObject()
                                    .put("path", rel)
                                    .put("size", child.length())
                                    .put("modifiedMs", child.lastModified())
                            )
                        }
                    }
                }
            }
            val rootDir = document(args.root, "")
            walk(rootDir, "", false)
            JSObject().put("assets", assets)
        }
    }

    @Command fun readAssetB64(invoke: Invoke) {
        val args = invoke.parseArgs(PathArgs::class.java)
        execute(invoke) {
            val file = document(args.root, args.path.trimStart('/'))
            val raw = activity.contentResolver.openInputStream(file.uri)?.use { it.readBytes() } ?: throw Exception("无法读取图片")
            JSObject().put("data", Base64.encodeToString(raw, Base64.NO_WRAP))
        }
    }

    @Command fun writeAssetB64(invoke: Invoke) {
        val args = invoke.parseArgs(PathArgs::class.java)
        execute(invoke) {
            val cleanPath = args.path.trimStart('/')
            val parts = cleanPath.split('/').filter { it.isNotEmpty() }
            if (parts.isEmpty() || parts.any { it == "." || it == ".." }) throw Exception("无效的图片路径")
            val fileName = parts.last()
            val parentDir = parts.dropLast(1).joinToString("/")
            val dir = ensureDirectory(args.root, parentDir)
            val existing = dir.findFile(fileName)
            val target = if (existing != null && existing.isFile) existing
            else dir.createFile("application/octet-stream", fileName) ?: throw Exception("无法创建图片文件：$fileName")
            val raw = Base64.decode(args.data, Base64.DEFAULT)
            activity.contentResolver.openOutputStream(target.uri, "wt")?.use { out ->
                out.write(raw)
                out.flush()
            } ?: throw Exception("写入图片失败：$fileName")
            JSObject().put("ok", true)
        }
    }

    @Command fun saveImageToGallery(invoke: Invoke) {
        val args = invoke.parseArgs(PathArgs::class.java)
        thread {
            try {
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
                    throw Exception("系统版本过低，请长按图片手动保存")
                }
                val raw = Base64.decode(args.data, Base64.DEFAULT)
                val fileName = args.name.ifBlank { "QNote闪念-${System.currentTimeMillis()}.png" }
                val resolver = activity.contentResolver
                val pending = android.content.ContentValues().apply {
                    put(MediaStore.Images.Media.DISPLAY_NAME, fileName)
                    put(MediaStore.Images.Media.MIME_TYPE, "image/png")
                    put(MediaStore.Images.Media.RELATIVE_PATH, "Pictures/QNote")
                    put(MediaStore.Images.Media.IS_PENDING, 1)
                }
                val uri = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, pending)
                    ?: throw Exception("无法在相册中创建图片")
                try {
                    resolver.openOutputStream(uri)?.use { out ->
                        out.write(raw)
                        out.flush()
                    } ?: throw Exception("写入相册失败")
                    val done = android.content.ContentValues().apply {
                        put(MediaStore.Images.Media.IS_PENDING, 0)
                    }
                    resolver.update(uri, done, null, null)
                } catch (e: Exception) {
                    runCatching { resolver.delete(uri, null, null) }
                    throw e
                }
                activity.runOnUiThread { invoke.resolve(JSObject().put("ok", true).put("uri", uri.toString())) }
            } catch (e: Exception) {
                activity.runOnUiThread { invoke.reject("保存到相册失败：${e.message}") }
            }
        }
    }

    @Command fun deleteNote(invoke: Invoke) {
        val args = invoke.parseArgs(PathArgs::class.java)
        execute(invoke) {
            val cleanPath = args.path.trimStart('/')
            val file = document(args.root, cleanPath)
            if (!file.isFile) throw Exception("只能删除笔记文件")
            if (!file.delete()) throw Exception("无法删除文件：$cleanPath")
            JSObject().put("deleted", true)
        }
    }

    @Command fun deleteDirectory(invoke: Invoke) {
        val args = invoke.parseArgs(PathArgs::class.java)
        execute(invoke) {
            val cleanFolder = args.folder.trim('/').trim()
            if (cleanFolder.isEmpty() || cleanFolder == "." || cleanFolder == "..") {
                throw Exception("无效的文件夹路径")
            }
            val dir = document(args.root, cleanFolder)
            if (!dir.isDirectory) throw Exception("目标不是文件夹：$cleanFolder")
            val deletedPaths = JSONArray()
            fun collectFiles(curr: DocumentFile, prefix: String) {
                for (child in curr.listFiles()) {
                    val name = child.name ?: continue
                    val rel = "$prefix/$name"
                    if (child.isDirectory) {
                        collectFiles(child, rel)
                    } else if (child.isFile) {
                        deletedPaths.put(rel)
                    }
                }
            }
            collectFiles(dir, cleanFolder)
            if (!dir.delete()) throw Exception("无法删除文件夹：$cleanFolder")
            JSObject().put("deleted", true).put("deletedPaths", deletedPaths)
        }
    }

    @Command fun pickMarkdownFiles(invoke: Invoke) {
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "*/*"
            putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
            putExtra(
                Intent.EXTRA_MIME_TYPES,
                arrayOf("text/markdown", "text/plain", "application/octet-stream")
            )
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        startActivityForResult(invoke, intent, "markdownPickResult")
    }

    @ActivityCallback fun markdownPickResult(invoke: Invoke, result: ActivityResult) {
        if (result.resultCode != Activity.RESULT_OK || result.data == null) {
            invoke.resolve(JSObject().put("files", JSONArray()))
            return
        }
        val uris = mutableListOf<Uri>()
        val clip = result.data?.clipData
        if (clip != null) {
            for (i in 0 until clip.itemCount.coerceAtMost(30)) {
                clip.getItemAt(i)?.uri?.let { uris.add(it) }
            }
        } else {
            result.data?.data?.let { uris.add(it) }
        }
        if (uris.isEmpty()) {
            invoke.resolve(JSObject().put("files", JSONArray()))
            return
        }
        execute(invoke) {
            val files = JSONArray()
            for ((idx, uri) in uris.withIndex()) {
                val displayName = DocumentFile.fromSingleUri(activity, uri)?.name
                    ?: "导入笔记-${idx + 1}.md"
                val out = ByteArrayOutputStream()
                activity.contentResolver.openInputStream(uri)?.use { stream ->
                    val buf = ByteArray(8192)
                    while (true) {
                        val n = stream.read(buf)
                        if (n < 0) break
                        if (out.size() + n > 8 * 1024 * 1024) {
                            throw Exception("单个 Markdown 文件不能超过 8 MB：$displayName")
                        }
                        out.write(buf, 0, n)
                    }
                } ?: throw Exception("无法读取所选文件：$displayName")
                files.put(
                    JSObject()
                        .put("name", displayName)
                        .put("content", String(out.toByteArray(), Charsets.UTF_8))
                )
            }
            JSObject().put("files", files)
        }
    }
    @Command fun notifySync(invoke: Invoke) {
        val args = invoke.parseArgs(NotifySyncArgs::class.java)
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                val granted = activity.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) ==
                    PackageManager.PERMISSION_GRANTED
                if (!granted) {
                    invoke.resolve(JSObject().put("notified", false))
                    return
                }
            }
            val nm = activity.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
            if (nm == null) {
                invoke.resolve(JSObject().put("notified", false))
                return
            }
            val channelId = "qingji_sync"
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                val ch = NotificationChannel(
                    channelId,
                    "云同步与备份",
                    NotificationManager.IMPORTANCE_LOW
                ).apply {
                    description = "笔记与日历后台同步进度及完成提醒"
                    setShowBadge(false)
                }
                nm.createNotificationChannel(ch)
            }
            val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                Notification.Builder(activity, channelId)
            } else {
                @Suppress("DEPRECATION")
                Notification.Builder(activity)
            }
            val launchIntent = activity.packageManager.getLaunchIntentForPackage(activity.packageName)
            val contentIntent = launchIntent?.let {
                val flags = PendingIntent.FLAG_UPDATE_CURRENT or
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0
                PendingIntent.getActivity(activity, 0, it, flags)
            }
            builder
                .setSmallIcon(activity.applicationInfo.icon)
                .setContentTitle(args.title.ifBlank { "QNote" })
                .setContentText(args.body)
                .setOnlyAlertOnce(true)
                .setOngoing(args.ongoing)
                .setAutoCancel(!args.ongoing)
            if (contentIntent != null) {
                builder.setContentIntent(contentIntent)
            }
            if (args.ongoing && args.max > 0) {
                builder.setProgress(args.max, args.progress.coerceIn(0, args.max), false)
            } else {
                builder.setProgress(0, 0, false)
            }
            nm.notify(4102, builder.build())
            invoke.resolve(JSObject().put("notified", true))
        } catch (_: Exception) {
            invoke.resolve(JSObject().put("notified", false))
        }
    }
}
