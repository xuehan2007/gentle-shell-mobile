package com.gentlemobile.update

import android.content.Context
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.net.URL
import java.security.MessageDigest
import javax.net.ssl.HttpsURLConnection

class UpdateProvider : FileProvider()

@Suppress("DEPRECATION")
class GentleUpdateModule : Module() {
  private val context: Context get() = requireNotNull(appContext.reactContext)
  private val abi get() = Build.SUPPORTED_ABIS.first { it == "arm64-v8a" || it == "x86_64" }
  private fun apk() = File(context.cacheDir, "gentle-updates/update.apk")
  private fun version(info: PackageInfo) = if (Build.VERSION.SDK_INT >= 28) info.longVersionCode else info.versionCode.toLong()
  private fun signatures(info: PackageInfo) = if (Build.VERSION.SDK_INT >= 28) info.signingInfo?.apkContentsSigners?.toSet() else info.signatures?.toSet()

  private fun compatible(file: File): Boolean {
    val pm = context.packageManager
    val flags = if (Build.VERSION.SDK_INT >= 28) PackageManager.GET_SIGNING_CERTIFICATES else PackageManager.GET_SIGNATURES
    val old = pm.getPackageInfo(context.packageName, flags)
    val next = pm.getPackageArchiveInfo(file.path, flags) ?: return false
    val expected = signatures(old)
    return next.packageName == context.packageName && version(next) > version(old) &&
      !expected.isNullOrEmpty() && expected == signatures(next)
  }

  private fun sha256(file: File): String {
    val md = MessageDigest.getInstance("SHA-256")
    file.inputStream().buffered().use { input ->
      val buffer = ByteArray(65536)
      while (true) {
        val size = input.read(buffer)
        if (size < 0) break
        md.update(buffer, 0, size)
      }
    }
    return md.digest().joinToString("") { "%02x".format(it) }
  }

  @Synchronized private fun download(tag: String, digest: String): String {
    require(Regex("v[0-9]+[.][0-9]+[.][0-9]+-zh[.][0-9]+").matches(tag))
    require(Regex("[a-f0-9]{64}").matches(digest))
    val url = URL("https://github.com/xuehan2007/gentle-shell-mobile/releases/download/$tag/app-$abi-release.apk")
    val http = url.openConnection() as HttpsURLConnection
    val file = apk()
    file.parentFile!!.mkdirs()
    val tmp = File(file.parentFile, "download.part")
    try {
      http.connectTimeout = 20000
      http.readTimeout = 45000
      check(http.responseCode == 200 && http.url.protocol == "https")
      http.inputStream.use { input ->
        tmp.outputStream().use { output ->
          val buffer = ByteArray(65536)
          var total = 0L
          while (true) {
            val size = input.read(buffer)
            if (size < 0) break
            total += size
            check(total <= 300L * 1024 * 1024)
            output.write(buffer, 0, size)
          }
        }
      }
      check(sha256(tmp) == digest)
      if (!compatible(tmp)) return "incompatible"
      check(tmp.renameTo(file))
      return "ready"
    } finally {
      http.disconnect()
      tmp.delete()
    }
  }

  @Synchronized private fun install(digest: String): String {
    val file = apk()
    if (sha256(file) != digest || !compatible(file)) return "incompatible"
    val activity = requireNotNull(appContext.currentActivity)
    if (Build.VERSION.SDK_INT >= 26 && !context.packageManager.canRequestPackageInstalls()) {
      activity.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + context.packageName)))
      return "allow"
    }
    val uri = FileProvider.getUriForFile(context, context.packageName + ".updates", file)
    activity.startActivity(Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/vnd.android.package-archive")
      .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION))
    return "ready"
  }

  override fun definition() = ModuleDefinition {
    Name("GentleUpdate")
    Function("abi") { abi }
    AsyncFunction("download") { tag: String, digest: String -> download(tag, digest) }
    AsyncFunction("install") { digest: String -> install(digest) }
  }
}
