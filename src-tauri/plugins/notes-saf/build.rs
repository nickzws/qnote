const COMMANDS: &[&str] = &[
    "pick",
    "list_directory",
    "list_notes",
    "read_note",
    "read_asset",
];
fn main() {
    tauri_plugin::Builder::new(COMMANDS)
        .android_path("android")
        .build();
}
