---
description: Pause the Stream PM project, or close it as stopped.
argument-hint: "[close]"
disable-model-invocation: true
---
The user is stopping Stream coordination: $ARGUMENTS

Call `stream_project({action:"pause"})`. Only if the text above asks to close, call `stream_project({action:"close",reason:"stopped"})` instead. Then report what streams may still be doing. Dispatch nothing.
