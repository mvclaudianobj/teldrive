{ lib, stdenv, installShellFiles, buildGoModule, version, commit, buildDate, uiDist }:
buildGoModule {
  pname = "teldrive";
  inherit version;
  src = lib.cleanSourceWith {
    src = ../.;
    filter = path: _type:
      !(builtins.elem (baseNameOf path) [
        ".git"
        "bin"
        "result"
        "dist"
        "node_modules"
        "test-results"
      ]);
  };
  vendorHash = "sha256-IdX1/R9bxP6oq9M8ADWjWwY8q1CmEr+mQOTCEWGmkCg=";
  subPackages = [ "cmd/teldrive" ];
  env.CGO_ENABLED = "0";
  ldflags = [
    "-s"
    "-w"
    "-X main.version=${version}"
    "-X main.commit=${commit}"
    "-X main.date=${buildDate}"
  ];
  preBuild = ''
    cp -r ${uiDist} ui/dist
    chmod -R u+w ui/dist
  '';
  doCheck = false;
  nativeBuildInputs = [ installShellFiles ];
  postInstall = ''
    mv $out/bin/teldrive $out/bin/marksdrive
    ${lib.optionalString (stdenv.buildPlatform.canExecute stdenv.hostPlatform) ''
      installShellCompletion --cmd marksdrive \
        --bash <($out/bin/marksdrive completion bash) \
        --zsh <($out/bin/marksdrive completion zsh) \
        --fish <($out/bin/marksdrive completion fish)
    ''}
  '';
}
