using System;
using System.Globalization;
using System.IO;

internal static class StudioLanguage {
    static readonly string FileName = Path.Combine(DesktopInstaller.Profile, "language.txt");
    internal static string Current = Read();
    static string Read() {
        try {
            string saved = File.ReadAllText(FileName).Trim();
            if (saved == "en" || saved == "zh-CN") return saved;
        } catch (IOException) { } catch (UnauthorizedAccessException) { }
        return CultureInfo.CurrentUICulture.TwoLetterISOLanguageName == "zh" ? "zh-CN" : "en";
    }
    internal static string Text(string chinese, string english) { return Current == "en" ? english : chinese; }
    internal static void Select(string value) {
        if (value != "en" && value != "zh-CN") return;
        Directory.CreateDirectory(DesktopInstaller.Profile);
        File.WriteAllText(FileName, value);
        Current = value;
    }
}
