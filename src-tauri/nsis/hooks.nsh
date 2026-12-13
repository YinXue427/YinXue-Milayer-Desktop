; 安装器钩子：编译期被 installer.nsi 以绝对路径 !include，
; 所以 ${__FILEDIR__} 指向本文件所在的 src-tauri/nsis/，可以拿到同目录的图。
!define WELCOME_IMAGE "${__FILEDIR__}\welcome.bmp"
