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
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("notes-saf")
        .invoke_handler(tauri::generate_handler![
            pick,
            list_directory,
            list_notes,
            read_note,
            read_asset,
            write_note,
            create_directory
        ])
        .setup(|app: &AppHandle<R>, api: PluginApi<R, ()>| {
            let handle = api.register_android_plugin("app.qingji.notessaf", "NotesSafPlugin")?;
            app.manage(Saf(handle));
            Ok(())
        })
        .build()
}
