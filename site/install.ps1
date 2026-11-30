# dummyPlane installer for Windows (x64). Needs no Node and no administrator rights.
#
#   irm https://mullaahmed.github.io/dummyPlane/install.ps1 | iex
#
# What it does: asks GitHub for the latest dummyPlane release, downloads its Windows
# setup (dummyPlane_<version>_x64-setup.exe) to a temporary folder, compares its SHA-256
# with the checksum GitHub records for that file, and stops if they differ. Then it runs
# the setup. It checks that checksum only; `npx dummyplane` also checks the update signature.
#
# Optional, set before running:
#   $env:DUMMYPLANE_SILENT = 1    run the setup without showing it, then open dummyPlane (refuses when dummyPlane is running)
#   $env:DUMMYPLANE_DRY_RUN = 1   download and check only; install nothing

function Install-DummyPlane {
    $ErrorActionPreference = 'Stop'
    $ProgressPreference = 'SilentlyContinue'   # the progress bar makes downloads in Windows PowerShell 5.1 very slow
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

    $arch = if ($env:PROCESSOR_ARCHITEW6432) { $env:PROCESSOR_ARCHITEW6432 } else { $env:PROCESSOR_ARCHITECTURE }
    if ($arch -ne 'AMD64') {
        throw "dummyPlane has no installer for $arch yet. Build it from source: https://github.com/MullaAhmed/dummyPlane#build-from-source"
    }

    $release = Invoke-RestMethod -Uri 'https://api.github.com/repos/MullaAhmed/dummyPlane/releases/latest' -Headers @{ 'User-Agent' = 'dummyplane-install'; Accept = 'application/vnd.github+json' }
    $asset = $release.assets | Where-Object { $_.name -like 'dummyPlane_*_x64-setup.exe' } | Select-Object -First 1
    if (-not $asset) { throw "Release $($release.tag_name) has no Windows setup." }
    if ($asset.digest -notmatch '^sha256:([0-9a-f]{64})$') { throw "GitHub gives no SHA-256 for $($asset.name), so it cannot be checked. Nothing was installed." }
    $expected = $Matches[1]

    $dir = Join-Path $env:TEMP ('dummyplane-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
    New-Item -ItemType Directory -Path $dir | Out-Null
    $file = Join-Path $dir $asset.name
    $keep = $false
    try {
        Write-Host "dummyPlane $($release.tag_name.TrimStart('v')) for Windows (x64)"
        Write-Host "Downloading $($asset.name)"
        Invoke-WebRequest -Uri $asset.browser_download_url -OutFile $file -UseBasicParsing

        $actual = (Get-FileHash -Algorithm SHA256 -Path $file).Hash
        if ($actual -ne $expected) { throw "The download does not match the SHA-256 GitHub records ($actual, not $expected). Nothing was installed and the download is deleted." }
        Write-Host "SHA-256 matches the one GitHub records: $actual"

        if ($env:DUMMYPLANE_DRY_RUN -eq '1') {
            $keep = $true
            Write-Host "Verified file: $file"
            Write-Host 'Dry run: nothing was installed or started.'
            return
        }
        if ($env:DUMMYPLANE_SILENT -eq '1') {
            # A silent setup closes a running dummyPlane without asking, and the terminals in it.
            if (Get-Process -Name dummyplane -ErrorAction SilentlyContinue) { throw 'dummyPlane is running, and a silent setup would close it without asking. Close it first, or run without DUMMYPLANE_SILENT: the setup then asks.' }
            $setup = Start-Process -FilePath $file -ArgumentList '/S', '/R' -Wait -PassThru   # /S: no wizard; /R: open dummyPlane when done
            if ($setup.ExitCode -ne 0) { throw "The setup did not finish (exit code $($setup.ExitCode))." }
            Write-Host 'dummyPlane is installed and opening.'
        } else {
            Write-Host 'Running the setup...'
            Start-Process -FilePath $file -Wait
        }
    } finally {
        if (-not $keep) { Remove-Item -Recurse -Force -Path $dir -ErrorAction SilentlyContinue }
    }
}

Install-DummyPlane
