#Requires -Version 7.2
function Write-FrameRoomSignature {
    param([Security.Cryptography.RSA]$Key, [string]$File, [string]$Version)
    $hash = (Get-FileHash -LiteralPath $File -Algorithm SHA256).Hash.ToLowerInvariant()
    $message = "Vitya23/FrameRoom`nv$Version`nFrameRoom.exe`n$hash`n"
    $data = [Text.Encoding]::UTF8.GetBytes($message)
    $alg = [Security.Cryptography.HashAlgorithmName]::SHA256
    $pad = [Security.Cryptography.RSASignaturePadding]::Pkcs1
    $signature = $Key.SignData($data,$alg,$pad)
    if (!$Key.VerifyData($data,$signature,$alg,$pad)) { throw 'Signing error' }
    [IO.File]::WriteAllBytes("$File.sig",$signature)
    Write-Host "SHA-256 $hash"
}

function Write-FrameRoomReleaseSignature {
    $key = [Security.Cryptography.RSA]::Create()
    $keyfile = Join-Path $env:LOCALAPPDATA 'FrameRoom/release-signing.dpapi'
    try {
        $bytes = [Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($keyfile),$null,'CurrentUser')
        $count = 0
        $key.ImportPkcs8PrivateKey($bytes,[ref]$count)
        if ($key.ToXmlString($false) -cne (Get-Content 'src/public.xml' -Raw).Trim()) { throw 'Unknown signing identity' }
        $version = (Get-Content VERSION -Raw).Trim()
        $file = (Resolve-Path 'dist/FrameRoom.exe').Path
        if ([Reflection.AssemblyName]::GetAssemblyName($file).Version.ToString(3) -cne $version) { throw 'Version mismatch' }
        Write-FrameRoomSignature $key $file $version
    } finally {
        $key.Dispose()
        if ($bytes) { [Array]::Clear($bytes,0,$bytes.Length) }
    }
}
