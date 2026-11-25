const COMMANDS: &[&str] = &[
    "pick",
    "list_directory",
    "list_notes",
    "read_note",
    "read_asset",
    "write_note",
    "create_directory",
];
fn main() {
    tauri_plugin::Builder::new(COMMANDS)
        .android_path("android")
        .build();
}
