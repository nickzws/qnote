package app.qingji.notessaf

import android.app.Activity
import android.content.Intent
import android.net.Uri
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
import kotlin.concurrent.thread

@InvokeArg class PathArgs { var root: String = ""; var folder: String = ""; var path: String = ""; var asset: String = ""; var content: String = ""; var name: String = "" }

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
    private fun notesIn(directory: DocumentFile, folder: String): Pair<JSONArray, JSONArray> {
        val folders = JSONArray(); val notes = JSONArray()
        val children = directory.listFiles().sortedBy { it.name ?: "" }
        for (child in children) {
            val name = child.name ?: continue
            if (name.startsWith(".") || name == "assets") continue
            val relative = if (folder.isEmpty()) name else "$folder/$name"
            if (child.isDirectory) folders.put(relative)
            else if (child.isFile && (name.endsWith(".md") || name.endsWith(".qnote"))) {
                val ext = name.substringAfterLast('.')
                val format = if (ext == "qnote") "qingji" else "md"
                notes.put(JSObject().put("path",relative).put("name",name.substringBeforeLast('.')).put("folder",folder).put("format",format))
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
    @Command fun readNote(invoke: Invoke) {
        val args = invoke.parseArgs(PathArgs::class.java)
        execute(invoke) {
            val file = document(args.root, args.path)
            if (!file.isFile) throw Exception("所选项目不是文件")
            val content = activity.contentResolver.openInputStream(file.uri)?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: throw Exception("无法打开文件")
            JSObject().put("content",content).put("revision","android-read-only")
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
            val mime = if (fileName.endsWith(".qnote")) "application/json" else "text/markdown"
            val existing = dir.findFile(fileName)
            val targetFile = when {
                existing != null && existing.isFile -> existing
                existing != null -> throw Exception("同名文件夹已存在：$fileName")
                else -> dir.createFile(mime, fileName) ?: throw Exception("无法创建文件（请确认目录有写入权限）：$fileName")
            }
            activity.contentResolver.openOutputStream(targetFile.uri, "wt")?.use { stream ->
                stream.write(args.content.toByteArray(Charsets.UTF_8))
                stream.flush()
            } ?: throw Exception("无法写入文件：$fileName")
            JSObject().put("path", cleanPath).put("revision", "android-${System.currentTimeMillis()}")
        }
    }
}
