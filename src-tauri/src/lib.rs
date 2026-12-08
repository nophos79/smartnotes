use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::path::PathBuf;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};
use url::{form_urlencoded, Url};

const GOOGLE_DESKTOP_CLIENT_ID: Option<&str> = option_env!("GOOGLE_DESKTOP_CLIENT_ID");
const GOOGLE_DESKTOP_CLIENT_SECRET: Option<&str> = option_env!("GOOGLE_DESKTOP_CLIENT_SECRET");
const GOOGLE_OAUTH_SCOPE: &str = "https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/userinfo.profile https://www.googleapis.com/auth/userinfo.email";

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct GoogleUser {
    pub email: Option<String>,
    pub name: Option<String>,
    pub picture: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct StoredSession {
    refresh_token: String,
    access_token: String,
    expires_at_ms: u64,
    user: Option<GoogleUser>,
}

#[derive(Debug, Clone, Serialize)]
pub struct DesktopSessionResponse {
    pub access_token: String,
    pub expires_in: u64,
    pub user: Option<GoogleUser>,
}

#[derive(Debug, Deserialize)]
struct TokenEndpointResponse {
    access_token: Option<String>,
    expires_in: Option<u64>,
    refresh_token: Option<String>,
    error: Option<String>,
    error_description: Option<String>,
}

struct CallbackOutcome {
    code: Option<String>,
    state: Option<String>,
    error: Option<String>,
    error_description: Option<String>,
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn desktop_oauth_credentials() -> Result<(String, String), String> {
    let client_id = GOOGLE_DESKTOP_CLIENT_ID
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .or_else(|| {
            std::env::var("GOOGLE_DESKTOP_CLIENT_ID")
                .ok()
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
        });

    let client_secret = GOOGLE_DESKTOP_CLIENT_SECRET
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .or_else(|| {
            std::env::var("GOOGLE_DESKTOP_CLIENT_SECRET")
                .ok()
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
        });

    match (client_id, client_secret) {
        (Some(id), Some(secret)) => Ok((id, secret)),
        _ => Err(
            "Faltan las credenciales OAuth de escritorio (GOOGLE_DESKTOP_CLIENT_ID / GOOGLE_DESKTOP_CLIENT_SECRET). Compila la app con los secrets configurados.".to_string()
        ),
    }
}

fn session_file_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("No se pudo acceder a la carpeta de datos de la aplicación: {}", e))?;
    Ok(dir.join("google_session.json"))
}

fn load_stored_session(app: &AppHandle) -> Result<Option<StoredSession>, String> {
    let path = session_file_path(app)?;
    if !path.exists() {
        return Ok(None);
    }
    let content = fs::read_to_string(&path)
        .map_err(|e| format!("Error leyendo la sesión guardada: {}", e))?;
    match serde_json::from_str::<StoredSession>(&content) {
        Ok(session) => Ok(Some(session)),
        Err(_) => Ok(None),
    }
}

fn save_stored_session(app: &AppHandle, session: &StoredSession) -> Result<(), String> {
    let path = session_file_path(app)?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("No se pudo crear el directorio de datos: {}", e))?;
    }
    let json = serde_json::to_string_pretty(session)
        .map_err(|e| format!("Error serializando la sesión: {}", e))?;
    fs::write(&path, json).map_err(|e| format!("Error guardando la sesión en disco: {}", e))
}

fn remove_stored_session(app: &AppHandle) {
    if let Ok(path) = session_file_path(app) {
        let _ = fs::remove_file(path);
    }
}

fn http_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|e| format!("Error creando cliente HTTP: {}", e))
}

async fn fetch_userinfo(client: &reqwest::Client, access_token: &str) -> Option<GoogleUser> {
    let res = client
        .get("https://www.googleapis.com/oauth2/v3/userinfo")
        .bearer_auth(access_token)
        .send()
        .await
        .ok()?;
    if !res.status().is_success() {
        return None;
    }
    res.json::<GoogleUser>().await.ok()
}

fn build_callback_html(is_success: bool, detail: &str) -> String {
    let (badge, title, subtitle, color) = if is_success {
        (
            "Conexión completada",
            "¡Sesión iniciada en SmartNotes!",
            "Tu cuenta de Google ya está vinculada de forma persistente. Puedes cerrar esta pestaña y volver a la aplicación.",
            "#10b981",
        )
    } else {
        (
            "No se pudo completar",
            "Inicio de sesión cancelado",
            detail,
            "#ef4444",
        )
    };

    format!(
        r#"<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>{title} — SmartNotes</title>
  <style>
    body {{
      margin: 0;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      background: #0f172a;
      color: #f8fafc;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      padding: 1.5rem;
    }}
    .card {{
      max-width: 440px;
      width: 100%;
      background: #1e293b;
      border: 1px solid #334155;
      border-top: 4px solid {color};
      border-radius: 16px;
      padding: 2rem;
      text-align: center;
      box-shadow: 0 20px 50px rgba(0,0,0,0.4);
    }}
    .pill {{
      display: inline-block;
      padding: 0.25rem 0.75rem;
      border-radius: 999px;
      font-size: 0.8rem;
      font-weight: 600;
      background: rgba(16, 185, 129, 0.14);
      color: {color};
      margin-bottom: 1rem;
    }}
    h1 {{ font-size: 1.35rem; margin: 0 0 0.75rem; }}
    p {{ color: #cbd5e1; font-size: 0.95rem; line-height: 1.55; margin: 0; }}
  </style>
</head>
<body>
  <div class="card">
    <div class="pill">{badge}</div>
    <h1>{title}</h1>
    <p>{subtitle}</p>
  </div>
  <script>setTimeout(function() {{ try {{ window.close(); }} catch (e) {{}} }}, 2500);</script>
</body>
</html>"#
    )
}

fn wait_for_oauth_callback(listener: TcpListener) -> Result<CallbackOutcome, String> {
    listener
        .set_nonblocking(true)
        .map_err(|e| format!("Error configurando servidor local OAuth: {}", e))?;

    let deadline = Instant::now() + Duration::from_secs(180);

    loop {
        if Instant::now() >= deadline {
            return Err("Tiempo de espera agotado (3 minutos) esperando la autorización en el navegador.".to_string());
        }

        match listener.accept() {
            Ok((mut stream, _)) => {
                let _ = stream.set_nonblocking(false);
                let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
                let mut buffer = [0u8; 8192];
                let bytes_read = stream.read(&mut buffer).unwrap_or(0);
                let request_str = String::from_utf8_lossy(&buffer[..bytes_read]);
                let first_line = request_str.lines().next().unwrap_or("");
                let target = first_line.split_whitespace().nth(1).unwrap_or("/");

                let parsed_url = Url::parse(&format!("http://127.0.0.1{}", target)).ok();
                let path = parsed_url.as_ref().map(|u| u.path()).unwrap_or("/");

                if path != "/callback" {
                    let resp = "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
                    let _ = stream.write_all(resp.as_bytes());
                    let _ = stream.flush();
                    continue;
                }

                let mut code = None;
                let mut state = None;
                let mut error = None;
                let mut error_description = None;

                if let Some(url) = parsed_url {
                    for (k, v) in url.query_pairs() {
                        match k.as_ref() {
                            "code" => code = Some(v.into_owned()),
                            "state" => state = Some(v.into_owned()),
                            "error" => error = Some(v.into_owned()),
                            "error_description" => error_description = Some(v.into_owned()),
                            _ => {}
                        }
                    }
                }

                let is_ok = error.is_none() && code.is_some();
                let err_msg = error_description
                    .as_deref()
                    .or(error.as_deref())
                    .unwrap_or("Se rechazó el permiso o no se recibió código de autorización.");
                let body = build_callback_html(is_ok, err_msg);
                let response = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    body.len(),
                    body
                );
                let _ = stream.write_all(response.as_bytes());
                let _ = stream.flush();

                return Ok(CallbackOutcome {
                    code,
                    state,
                    error,
                    error_description,
                });
            }
            Err(err) if err.kind() == std::io::ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(50));
            }
            Err(err) => {
                return Err(format!("Error escuchando la redirección OAuth: {}", err));
            }
        }
    }
}

#[tauri::command]
pub async fn google_desktop_login(
    app: AppHandle,
    login_hint: Option<String>,
) -> Result<DesktopSessionResponse, String> {
    let (client_id, client_secret) = desktop_oauth_credentials()?;

    let listener = TcpListener::bind("127.0.0.1:0")
        .map_err(|e| format!("No se pudo abrir puerto local para Google OAuth: {}", e))?;
    let port = listener
        .local_addr()
        .map_err(|e| format!("Error obteniendo puerto local: {}", e))?
        .port();
    let redirect_uri = format!("http://127.0.0.1:{}/callback", port);

    let mut verifier_bytes = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut verifier_bytes);
    let code_verifier = URL_SAFE_NO_PAD.encode(verifier_bytes);

    let challenge_hash = Sha256::digest(code_verifier.as_bytes());
    let code_challenge = URL_SAFE_NO_PAD.encode(challenge_hash);

    let mut state_bytes = [0u8; 16];
    rand::thread_rng().fill_bytes(&mut state_bytes);
    let expected_state = URL_SAFE_NO_PAD.encode(state_bytes);

    let mut auth_params: Vec<(&str, &str)> = vec![
        ("client_id", client_id.as_str()),
        ("redirect_uri", redirect_uri.as_str()),
        ("response_type", "code"),
        ("scope", GOOGLE_OAUTH_SCOPE),
        ("code_challenge", code_challenge.as_str()),
        ("code_challenge_method", "S256"),
        ("state", expected_state.as_str()),
        ("access_type", "offline"),
        ("prompt", "select_account consent"),
    ];

    let hint_trimmed = login_hint
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    if let Some(ref hint) = hint_trimmed {
        auth_params.push(("login_hint", hint.as_str()));
    }

    let auth_url = Url::parse_with_params("https://accounts.google.com/o/oauth2/v2/auth", auth_params)
        .map_err(|e| format!("Error construyendo URL de Google OAuth: {}", e))?;

    open::that(auth_url.as_str())
        .map_err(|e| format!("No se pudo abrir el navegador del sistema: {}", e))?;

    let outcome = tokio::task::spawn_blocking(move || wait_for_oauth_callback(listener))
        .await
        .map_err(|e| format!("Error interno en tarea de autenticación: {}", e))??;

    if let Some(err) = outcome.error {
        let detail = outcome.error_description.unwrap_or(err);
        return Err(format!("Autenticación cancelada o rechazada: {}", detail));
    }

    if outcome.state.as_deref() != Some(expected_state.as_str()) {
        return Err("Validación de seguridad OAuth (state) incorrecta.".to_string());
    }

    let code = outcome
        .code
        .ok_or_else(|| "Google no devolvió ningún código de autorización.".to_string())?;

    let form_body = form_urlencoded::Serializer::new(String::new())
        .append_pair("client_id", &client_id)
        .append_pair("client_secret", &client_secret)
        .append_pair("code", &code)
        .append_pair("code_verifier", &code_verifier)
        .append_pair("grant_type", "authorization_code")
        .append_pair("redirect_uri", &redirect_uri)
        .finish();

    let client = http_client()?;
    let token_res = client
        .post("https://oauth2.googleapis.com/token")
        .header("Content-Type", "application/x-www-form-urlencoded")
        .body(form_body)
        .send()
        .await
        .map_err(|e| format!("Error de red intercambiando código con Google: {}", e))?;

    let token_data = token_res
        .json::<TokenEndpointResponse>()
        .await
        .map_err(|e| format!("Respuesta inválida de Google al solicitar tokens: {}", e))?;

    if let Some(err) = token_data.error {
        let desc = token_data.error_description.unwrap_or(err);
        return Err(format!("Google rechazó la emisión de tokens: {}", desc));
    }

    let access_token = token_data
        .access_token
        .ok_or_else(|| "Google no devolvió access_token.".to_string())?;
    let expires_in = token_data.expires_in.unwrap_or(3600);

    let previous_refresh = load_stored_session(&app)
        .ok()
        .flatten()
        .map(|s| s.refresh_token);

    let refresh_token = token_data
        .refresh_token
        .or(previous_refresh)
        .ok_or_else(|| "Google no devolvió refresh_token para recordar la sesión.".to_string())?;

    let user = fetch_userinfo(&client, &access_token).await;

    let session = StoredSession {
        refresh_token,
        access_token: access_token.clone(),
        expires_at_ms: now_ms().saturating_add(expires_in.saturating_mul(1000)),
        user: user.clone(),
    };
    save_stored_session(&app, &session)?;

    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.set_focus();
    }

    Ok(DesktopSessionResponse {
        access_token,
        expires_in,
        user,
    })
}

#[tauri::command]
pub async fn google_desktop_get_session(
    app: AppHandle,
    force_refresh: Option<bool>,
) -> Result<Option<DesktopSessionResponse>, String> {
    let Some(mut session) = load_stored_session(&app)? else {
        return Ok(None);
    };

    let now = now_ms();
    if !force_refresh.unwrap_or(false)
        && !session.access_token.is_empty()
        && now.saturating_add(120_000) < session.expires_at_ms
    {
        return Ok(Some(DesktopSessionResponse {
            access_token: session.access_token,
            expires_in: (session.expires_at_ms - now) / 1000,
            user: session.user,
        }));
    }

    let (client_id, client_secret) = desktop_oauth_credentials()?;
    let form_body = form_urlencoded::Serializer::new(String::new())
        .append_pair("client_id", &client_id)
        .append_pair("client_secret", &client_secret)
        .append_pair("refresh_token", &session.refresh_token)
        .append_pair("grant_type", "refresh_token")
        .finish();

    let client = http_client()?;
    let token_res = client
        .post("https://oauth2.googleapis.com/token")
        .header("Content-Type", "application/x-www-form-urlencoded")
        .body(form_body)
        .send()
        .await
        .map_err(|e| format!("NETWORK_ERROR: {}", e))?;

    let status = token_res.status();
    let token_data = token_res
        .json::<TokenEndpointResponse>()
        .await
        .map_err(|e| format!("NETWORK_ERROR: respuesta inválida al renovar token ({})", e))?;

    if let Some(err) = token_data.error {
        if err == "invalid_grant" || status.as_u16() == 400 || status.as_u16() == 401 {
            remove_stored_session(&app);
            return Err("SESSION_REVOKED".to_string());
        }
        let desc = token_data.error_description.unwrap_or(err);
        return Err(format!("Error renovando sesión con Google: {}", desc));
    }

    let access_token = token_data
        .access_token
        .ok_or_else(|| "Google no devolvió access_token al renovar sesión.".to_string())?;
    let expires_in = token_data.expires_in.unwrap_or(3600);

    session.access_token = access_token.clone();
    session.expires_at_ms = now_ms().saturating_add(expires_in.saturating_mul(1000));
    if let Some(new_refresh) = token_data.refresh_token {
        session.refresh_token = new_refresh;
    }
    if session.user.is_none() {
        session.user = fetch_userinfo(&client, &access_token).await;
    }

    save_stored_session(&app, &session)?;

    Ok(Some(DesktopSessionResponse {
        access_token,
        expires_in,
        user: session.user,
    }))
}

#[tauri::command]
pub async fn google_desktop_logout(app: AppHandle) -> Result<(), String> {
    if let Ok(Some(session)) = load_stored_session(&app) {
        if let Ok(client) = http_client() {
            let body = form_urlencoded::Serializer::new(String::new())
                .append_pair("token", &session.refresh_token)
                .finish();
            let _ = client
                .post("https://oauth2.googleapis.com/revoke")
                .header("Content-Type", "application/x-www-form-urlencoded")
                .body(body)
                .send()
                .await;
        }
    }
    remove_stored_session(&app);
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            google_desktop_login,
            google_desktop_get_session,
            google_desktop_logout
        ])
        .run(tauri::generate_context!())
        .expect("Error ejecutando la aplicación de escritorio SmartNotes");
}
