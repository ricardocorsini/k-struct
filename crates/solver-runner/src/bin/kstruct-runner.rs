//! Local automation transport. Reuses the exact desktop engine resolver/process runner.
use kstruct_solver_runner::{resolve_engine, run, version};
use serde::{Deserialize, Serialize};
use std::{io::{self, Read}, path::PathBuf, sync::{Arc, atomic::{AtomicBool, Ordering}}, thread, time::Duration};

#[derive(Deserialize)]
#[serde(rename_all="camelCase", deny_unknown_fields)]
struct Request {
    protocol: u8,
    deck: String,
    resource_dir: PathBuf,
    executable: Option<String>,
    timeout_ms: u64,
    cancel_file: PathBuf,
}
#[derive(Serialize)]
#[serde(rename_all="camelCase")]
struct Response {
    protocol: u8,
    status: String,
    message: String,
    output: Option<String>,
    engine: Option<kstruct_solver_runner::EngineInfo>,
    stdout: String,
    stderr: String,
}
fn execute() -> Result<Response, String> {
    let mut source=String::new();
    io::stdin().take(2_500_001).read_to_string(&mut source).map_err(|e|e.to_string())?;
    if source.len()>2_500_000 { return Err("Requisição excede 2,5 MB.".into()); }
    let request: Request=serde_json::from_str(&source).map_err(|e|e.to_string())?;
    if request.protocol!=1 || !(1..=300_000).contains(&request.timeout_ms) || !request.resource_dir.is_absolute() || !request.cancel_file.is_absolute() {
        return Err("Protocolo/prazo/caminho de automação inválido.".into());
    }
    let mut engine=resolve_engine(&request.resource_dir,request.executable.as_deref(),false)?;
    let cancel=Arc::new(AtomicBool::new(false));let done=Arc::new(AtomicBool::new(false));
    let cancel_poll=cancel.clone();let done_poll=done.clone();
    let watcher=thread::spawn(move||{
        while !done_poll.load(Ordering::Acquire) {
            if request.cancel_file.exists(){cancel_poll.store(true,Ordering::Release);break;}
            thread::sleep(Duration::from_millis(20));
        }
    });
    let result=run(&request.deck,&engine,&cancel,Duration::from_millis(request.timeout_ms));
    done.store(true,Ordering::Release);let _=watcher.join();
    if let Some(v)=result.output.as_deref().and_then(version){engine.info.version=Some(v);}
    let status=serde_json::to_value(result.status).map_err(|e|e.to_string())?.as_str().unwrap_or("failed").to_owned();
    Ok(Response {protocol:1,status,message:result.message,output:result.output,engine:Some(engine.info),stdout:result.stdout,stderr:result.stderr})
}
fn main(){
    let response=execute().unwrap_or_else(|message|Response {protocol:1,status:"failed".into(),message,output:None,engine:None,stdout:String::new(),stderr:String::new()});
    let code=if response.status=="completed"{0}else{2};
    match serde_json::to_string(&response){Ok(json)=>println!("{json}"),Err(e)=>{eprintln!("{e}");std::process::exit(2);}}
    std::process::exit(code);
}
