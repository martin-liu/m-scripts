# Agent Instructions

This file provides instructions for AI agents working with this repository.

## Repository Overview

This is m-scripts, a personal CLI tools and shell scripts collection by Martin Liu.

### Project Structure

- `src/` - Rust source code for the `m` CLI tool
- `shell/` - Shell scripts for setup, aliases, and utilities
- `bin/` - Executable scripts (including `setup.sh`)
- `raycast/` - Raycast script commands
- `talon/` - Minimal Talon Voice config for Ghostty + Zellij terminal control and local Whisper dictation

### Key Components

1. **Rust CLI (`m`)**: A command-line tool built with Rust and Clap
   - Main entry: `src/main.rs`

2. **Shell Scripts**: Setup and utility scripts for macOS development environment
   - `bin/setup.sh` - Initial environment setup
   - `shell/install.sh` - Tool installation
   - `shell/alias.sh` - Shell aliases
   - `shell/zsh.sh` - Zsh configuration

3. **Talon Voice Config**: Minimal voice-control setup for terminal workflows
   - `talon/*.talon` - Voice command grammars
   - `talon/*.py` - Talon action implementations
   - `talon/bin/dictate-terminal.sh` - sox + whisper-cli dictation script
   - `bin/setup-talon.sh` - New-Mac Talon setup

## Coding Standards

### General Rules

- The README.md file must explain the purpose of the repository
- The README.md file must be free of typos, grammar mistakes, and broken English
- The README.md file must be as short as possible and must not duplicate code documentation
- Write every file in English (code, comments, docs, plans, records, handoffs and commit messages), even when the conversation is in Chinese; reply to the user in their language; keep the user's exact words as quoted data; do not translate existing files unasked

### Rust Code

- Functions should have doc comments explaining their purpose
- Use meaningful variable names
- Error messages should be clear and concise
- Keep code simple and pragmatic for a personal tool

### Shell Scripts

- Use POSIX-compliant syntax where possible
- Prefer `#!/bin/bash` for complex scripts
- Include header comments explaining script purpose
- Use meaningful variable names
- Quote all variable expansions

### Talon Config

- Keep commands scoped to Ghostty unless intentionally global
- Avoid short/common destructive phrases (use prefixes like `zel`, `term`, `pane`)
- Do not depend on talonhub/community scripts
- Keep dictation recording parameters conservative; verify speed before changing `rec silence` settings
- Use `actions.speech.disable()` for true sleep, not mode switching

## Testing

- Rust code may include inline tests in the same file (using `#[cfg(test)]`)
- Tests should verify basic functionality works correctly
- Keep tests simple and focused on one behavior at a time

## Change Guidelines

- Keep the existing code structure unless there is a strong reason to change it
- Minor inconsistencies and typos in existing code may be fixed
- New features should follow the existing patterns in the codebase
