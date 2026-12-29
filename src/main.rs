use anyhow::{Context, Result, anyhow};
use axum::{
    Router,
    extract::{DefaultBodyLimit, Multipart, Query, State},
    http::StatusCode,
    response::Json,
    routing::{get, post},
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{process::Command, sync::Arc};
use tinyasr::Models;

#[derive(Deserialize)]
struct TranscribeParams {
    #[serde(default = "default_language")]
    language: String,
}

fn default_language() -> String {
    "ru".to_string()
}

#[derive(Serialize)]
struct Transcription {
    text: String,
    language: String,
    duration: f64,
    segments: Vec<Value>,
}

#[derive(Serialize)]
struct Health {
    status: &'static str,
    engine: &'static str,
    device: &'static str,
}

fn load_models() -> Result<Models> {
    let mut models = Models::load_file("models/en-ru-uk.tzf", "models/silero_vad.onnx")
        .map_err(anyhow::Error::msg)
        .context("Check models/ and run node download-models.mjs from the project root")?;
    models.set_threads(4);
    Ok(models)
}

fn decode_audio(data: &[u8]) -> Result<Vec<f32>> {
    let mut input = tempfile::Builder::new().suffix(".audio").tempfile()?;

    std::io::Write::write_all(&mut input, data)?;

    let input = input.into_temp_path();
    let output = Command::new("ffmpeg")
        .args([
            "-nostdin",
            "-v",
            "error",
            "-protocol_whitelist",
            "file",
            "-i",
        ])
        .arg(&input)
        .args([
            "-f",
            "f32le",
            "-acodec",
            "pcm_f32le",
            "-ac",
            "1",
            "-ar",
            "16000",
            "pipe:1",
        ])
        .output()
        .context("Cannot start FFmpeg")?;

    if !output.status.success() {
        return Err(anyhow!(
            "FFmpeg: {}",
            String::from_utf8_lossy(&output.stderr)
        ));
    }

    if output.stdout.is_empty() || output.stdout.len() % 4 != 0 {
        return Err(anyhow!("Invalid or empty decoded audio"));
    }

    let pcm = output
        .stdout
        .chunks_exact(4)
        .map(|chunk| f32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]))
        .collect::<Vec<_>>();

    Ok(pcm)
}

fn recognize(models: &Models, pcm: &[f32], language: &str) -> Result<Transcription> {
    let mut file = tinyasr::Transcription::new(models, language, tinyasr::DEFAULT_BEAM)
        .map_err(anyhow::Error::msg)?;
    let mut text = String::new();
    let mut words = Vec::new();
    file.push(pcm);
    file.finish();
    for word in file.flatten() {
        if !text.is_empty() && !word.join {
            text.push(' ');
        }
        text.push_str(&word.text);
        let mut segment =
            serde_json::json!({"text": word.text, "start": word.start, "end": word.end});
        if word.join {
            segment["join"] = Value::Bool(true);
        }
        words.push(segment);
    }

    Ok(Transcription {
        text,
        language: language.to_string(),
        duration: pcm.len() as f64 / 16000.0,
        segments: words,
    })
}

async fn health() -> Json<Health> {
    Json(Health {
        status: "ok",
        engine: "tinyasr",
        device: "cpu",
    })
}

async fn transcribe(
    State(state): State<Arc<Models>>,
    Query(params): Query<TranscribeParams>,
    mut multipart: Multipart,
) -> Result<Json<Transcription>, (StatusCode, String)> {
    if !["ru", "en", "uk"].contains(&params.language.as_str()) {
        return Err((
            StatusCode::BAD_REQUEST,
            "Language must be ru, en or uk".into(),
        ));
    }

    let mut audio = None;

    while let Some(field) = multipart
        .next_field()
        .await
        .map_err(|e| (StatusCode::BAD_REQUEST, e.to_string()))?
    {
        if field.name() == Some("file") {
            audio = Some(
                field
                    .bytes()
                    .await
                    .map_err(|e| (StatusCode::BAD_REQUEST, e.to_string()))?,
            );
            break;
        }
    }

    let audio = audio.ok_or((
        StatusCode::BAD_REQUEST,
        "Missing multipart field: file".into(),
    ))?;

    if audio.is_empty() {
        return Err((StatusCode::BAD_REQUEST, "Empty audio".into()));
    }

    let models = state;
    let language = params.language;

    let result = tokio::task::spawn_blocking(move || -> Result<Transcription> {
        let pcm = decode_audio(&audio)?;
        recognize(&models, &pcm, &language)
    })
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
    .map_err(|e| (StatusCode::BAD_REQUEST, format!("{e:#}")))?;

    Ok(Json(result))
}

#[tokio::main]
async fn main() -> Result<()> {
    println!("Loading TinyASR models...");

    let models = Arc::new(load_models()?);

    let app = Router::new()
        .route("/health", get(health))
        .route("/v1/audio/transcriptions", post(transcribe))
        .layer(DefaultBodyLimit::max(100 * 1024 * 1024))
        .with_state(models);

    let listener = tokio::net::TcpListener::bind("127.0.0.1:8765").await?;

    println!("TinyASR API listening on http://127.0.0.1:8765");

    axum::serve(listener, app).await?;

    Ok(())
}
