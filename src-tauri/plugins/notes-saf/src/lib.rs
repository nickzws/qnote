use serde_json::{json, Value};
use tauri::{
    plugin::{Builder, PluginApi, PluginHandle, TauriPlugin},
    AppHandle, Manager, Runtime,
};

struct Saf<R: Runtime>(PluginHandle<R>);
#[tauri::command]
async fn pick<R: Runtime>(app: AppHandle<R>) -> Result<Value, String> {
    app.state::<Saf<R>>()
        .0
        .run_mobile_plugin("pick", json!({}))
        .map_err(|e| e.to_string())
}
#[tauri::command]
async fn list_directory<R: Runtime>(
    app: AppHandle<R>,
    root: String,
    folder: String,
) -> Result<Value, String> {
    app.state::<Saf<R>>()
        .0
        .run_mobile_plugin("listDirectory", json!({"root":root,"folder":folder}))
        .map_err(|e| e.to_string())
}
#[tauri::command]
async fn list_notes<R: Runtime>(app: AppHandle<R>, root: String) -> Result<Value, String> {
    app.state::<Saf<R>>()
        .0
        .run_mobile_plugin("listNotes", json!({"root":root}))
        .map_err(|e| e.to_string())
}
#[tauri::command]
async fn read_note<R: Runtime>(
    app: AppHandle<R>,
    root: String,
    path: String,
) -> Result<Value, String> {
    app.state::<Saf<R>>()
        .0
        .run_mobile_plugin("readNote", json!({"root":root,"path":path}))
        .map_err(|e| e.to_string())
}
#[tauri::command]
async fn read_asset<R: Runtime>(
    app: AppHandle<R>,
    root: String,
    path: String,
    asset: String,
) -> Result<Value, String> {
    app.state::<Saf<R>>()
        .0
        .run_mobile_plugin("readAsset", json!({"root":root,"path":path,"asset":asset}))
        .map_err(|e| e.to_string())
}
#[tauri::command]
async fn write_note<R: Runtime>(
    app: AppHandle<R>,
    root: String,
    path: String,
    content: String,
) -> Result<Value, String> {
    app.state::<Saf<R>>()
        .0
        .run_mobile_plugin("writeNote", json!({"root":root,"path":path,"content":content}))
        .map_err(|e| e.to_string())
}
#[tauri::command]
async fn create_directory<R: Runtime>(
    app: AppHandle<R>,
    root: String,
    folder: String,
    name: String,
) -> Result<Value, String> {
    app.state::<Saf<R>>()
        .0
        .run_mobile_plugin("createDirectory", json!({"root":root,"folder":folder,"name":name}))
        .map_err(|e| e.to_string())
}
#[tauri::command]
async fn delete_note<R: Runtime>(
    app: AppHandle<R>,
    root: String,
    path: String,
) -> Result<Value, String> {
    app.state::<Saf<R>>()
        .0
        .run_mobile_plugin("deleteNote", json!({"root":root,"path":path}))
        .map_err(|e| e.to_string())
}
#[tauri::command]
async fn delete_directory<R: Runtime>(
    app: AppHandle<R>,
    root: String,
    folder: String,
) -> Result<Value, String> {
    app.state::<Saf<R>>()
        .0
        .run_mobile_plugin("deleteDirectory", json!({"root":root,"folder":folder}))
        .map_err(|e| e.to_string())
}
#[tauri::command]
async fn pick_markdown_files<R: Runtime>(app: AppHandle<R>) -> Result<Value, String> {
    app.state::<Saf<R>>()
        .0
        .run_mobile_plugin("pickMarkdownFiles", json!({}))
        .map_err(|e| e.to_string())
}
#[tauri::command]
async fn notify_sync<R: Runtime>(
    app: AppHandle<R>,
    title: String,
    body: String,
    ongoing: Option<bool>,
    progress: Option<i32>,
    max: Option<i32>,
) -> Result<Value, String> {
    app.state::<Saf<R>>()
        .0
        .run_mobile_plugin(
            "notifySync",
            json!({
                "title": title,
                "body": body,
                "ongoing": ongoing.unwrap_or(false),
                "progress": progress.unwrap_or(0),
                "max": max.unwrap_or(0),
            }),
        )
        .map_err(|e| e.to_string())
}
#[tauri::command]
async fn pick_and_import_image<R: Runtime>(
    app: AppHandle<R>,
    root: String,
    path: String,
) -> Result<Value, String> {
    app.state::<Saf<R>>()
        .0
        .run_mobile_plugin("pickAndImportImage", json!({"root": root, "path": path}))
        .map_err(|e| e.to_string())
}
#[tauri::command]
async fn list_assets<R: Runtime>(app: AppHandle<R>, root: String) -> Result<Value, String> {
    app.state::<Saf<R>>()
        .0
        .run_mobile_plugin("listAssets", json!({"root": root}))
        .map_err(|e| e.to_string())
}
#[tauri::command]
async fn read_asset_b64<R: Runtime>(
    app: AppHandle<R>,
    root: String,
    path: String,
) -> Result<Value, String> {
    app.state::<Saf<R>>()
        .0
        .run_mobile_plugin("readAssetB64", json!({"root": root, "path": path}))
        .map_err(|e| e.to_string())
}
#[tauri::command]
async fn write_asset_b64<R: Runtime>(
    app: AppHandle<R>,
    root: String,
    path: String,
    data: String,
) -> Result<Value, String> {
    app.state::<Saf<R>>()
        .0
        .run_mobile_plugin(
            "writeAssetB64",
            json!({"root": root, "path": path, "data": data}),
        )
        .map_err(|e| e.to_string())
}
#[tauri::command]
async fn save_image_to_gallery<R: Runtime>(
    app: AppHandle<R>,
    data: String,
    name: String,
) -> Result<Value, String> {
    app.state::<Saf<R>>()
        .0
        .run_mobile_plugin("saveImageToGallery", json!({"data": data, "name": name}))
        .map_err(|e| e.to_string())
}
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("notes-saf")
        .invoke_handler(tauri::generate_handler![
            pick,
            list_directory,
            list_notes,
            read_note,
            read_asset,
            write_note,
            create_directory,
            delete_note,
            delete_directory,
            pick_markdown_files,
            notify_sync,
            pick_and_import_image,
            list_assets,
            read_asset_b64,
            write_asset_b64,
            save_image_to_gallery
        ])
        .setup(|app: &AppHandle<R>, api: PluginApi<R, ()>| {
            let handle = api.register_android_plugin("app.qingji.notessaf", "NotesSafPlugin")?;
            app.manage(Saf(handle));
            Ok(())
        })
        .build()
}
