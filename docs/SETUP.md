# Development Setup

This project uses an Angular frontend and an ASP.NET Core backend. Use this guide
to install the required tools and verify they are available on your machine.

## Required installs

### 1) Git
- **Used for:** cloning the repository and managing source control.
- **Verify:** `git --version`

### 2) Node.js (22.22.3 or later, or 24.15 or later) with npm
- **Used for:** frontend tooling and package installation.
- **Verify:** `node --version` and `npm --version`

### 3) Angular CLI
- **Used for:** running the Angular dev server and scaffolding frontend code.
- **Verify:** `ng version`

### 4) .NET SDK (8.x)
- **Used for:** building and running the ASP.NET Core Minimal API backend
  (including restoring NuGet dependencies like NAudio).
- **Verify:** `dotnet --version` and `dotnet --list-sdks`

## Optional tools

- **Docker with Compose:** runs the whole app with `docker compose up --build`, and is the way to
  run the API on Linux or macOS (see the [README](../README.md#quick-start)).
- **Editor/IDE:** VS Code, Visual Studio, or Rider.
- **API testing:** Postman or curl.

## Automated setup (recommended)

Run the OS-specific setup script from the repository root. The scripts check for
each required install and attempt to install missing items using the platform's
package manager.

### Windows (PowerShell)

```
powershell -ExecutionPolicy Bypass -File .\scripts\dev-setup.ps1
```

To only check without installing:
```
powershell -ExecutionPolicy Bypass -File .\scripts\dev-setup.ps1 -CheckOnly
```

### macOS / Linux (bash)

```
bash ./scripts/dev-setup.sh
```

To only check without installing:
```
bash ./scripts/dev-setup.sh --check
```

## Manual install notes

If a package manager is not available or an install fails, the scripts will
print guidance for manual installation. Use the verification commands above
after installing each tool.
