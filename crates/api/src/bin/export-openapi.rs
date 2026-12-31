fn main() -> Result<(), Box<dyn std::error::Error>> {
    println!("{}", serde_json::to_string_pretty(&arcavin_api::openapi())?);
    Ok(())
}
