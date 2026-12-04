const COMMANDS: &[&str] = &[
    "pick",
    "list_directory",
    "list_notes",
    "read_note",
    "read_asset",
    "write_note",
    "create_directory",
    "delete_note",
    "delete_directory",
    "pick_markdown_files",
    "notify_sync",
    "pick_and_import_image",
    "list_assets",
    "read_asset_b64",
    "write_asset_b64",
    "save_image_to_gallery",
];
fn main() {
    tauri_plugin::Builder::new(COMMANDS)
        .android_path("android")
        .build();
}
