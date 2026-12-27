@echo off
set BUILD_DIR=dist
call :greet build
goto :eof

:greet
echo building %~1 into %BUILD_DIR%
exit /b 0
