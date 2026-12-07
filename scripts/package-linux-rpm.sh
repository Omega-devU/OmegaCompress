#!/usr/bin/env bash
set -euo pipefail

payload="$(realpath "$1")"
name="$2"
app_id="$3"
version="$4"
output="$(realpath -m "$5")"
release="${6:-1}"
work="$(mktemp -d)"
trap 'rm -rf -- "$work"' EXIT

cat > "$work/$name.spec" <<'EOF'
Name:           %{omega_name}
Version:        %{omega_version}
Release:        %{omega_release}%{?dist}
Summary:        Media optimization and archive manager
License:        See bundled license notices
BuildArch:      x86_64

%global __provides_exclude_from ^%{_libdir}/%{name}/
%if "%{name}" == "omegacompress-public"
%global __requires_exclude ^lib(aom|SvtAv1Enc|vpx|opus|mp3lame|webp|webpmux|sharpyuv)[.]so
%else
# The complete edition bundles some of the same ELF sidecars as the public one.
%global _build_id_links none
%endif
%global debug_package %{nil}

%description
Optimize media and create or extract archives.

%install
mkdir -p "%{buildroot}%{_libdir}/%{name}" "%{buildroot}%{_bindir}" "%{buildroot}%{_datadir}"
cp -a "%{omega_payload}/bin/." "%{buildroot}%{_libdir}/%{name}/"
cp -a "%{omega_payload}/share/." "%{buildroot}%{_datadir}/"
ln -s "../%{_lib}/%{name}/omegacompress" "%{buildroot}%{_bindir}/%{name}"

%files
%{_bindir}/%{name}
%{_libdir}/%{name}/
%{_datadir}/applications/%{omega_app_id}.desktop
%{_datadir}/icons/hicolor/*/apps/%{omega_app_id}.png
%if "%{name}" == "omegacompress-public"
%license %{_docdir}/%{name}/LICENSES.md
%endif
%license %{_docdir}/%{name}/THIRD_PARTY_LICENSES.md
%doc %{_docdir}/%{name}/BUILD_VERSION
EOF

rpmbuild -bb --define "_topdir $work" --define "omega_version $version" \
    --define "omega_name $name" --define "omega_app_id $app_id" \
    --define "omega_release $release" --define "omega_payload $payload" "$work/$name.spec"
mkdir -p "$(dirname "$output")"
install -m644 "$work/RPMS/x86_64/$name-$version-$release"*.rpm "$output"
