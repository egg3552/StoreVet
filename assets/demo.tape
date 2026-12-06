# Charm VHS tape for StoreVet README demo
# Render locally:  vhs assets/demo.tape
# Or via GitHub:   .github/workflows/demo.yml (charmbracelet/vhs-action@v2)

Output assets/demo.gif

Require node

Set Shell "bash"
Set FontSize 13
Set Width 1160
Set Height 980
Set Padding 20
Set Theme "TokyoNight"
Set WindowBar Colorful
Set TypingSpeed 45ms

Hide
Type "export PS1='$ '"
Enter
Type "storevet() { node dist/cli.js \"$@\"; }"
Enter
Type "clear"
Enter
Show

Sleep 500ms
Type "storevet ./tests/fixtures/demo-app"
Sleep 300ms
Enter

Sleep 1.5s
Type "echo \"Exit code: $?\""
Enter

Sleep 4.5s
