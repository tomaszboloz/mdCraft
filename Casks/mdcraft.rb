cask "mdcraft" do
  version "1.2.1"
  sha256 "d1f802091fbda3b6d84911ceec60583c5ad304e06060251e12146590f7ba9c2e"

  url "https://github.com/tomaszboloz/mdCraft/releases/download/v#{version}/mdCraft_#{version}_universal.dmg"
  name "mdCraft"
  desc "Markdown editor for ordinary folders"
  homepage "https://github.com/tomaszboloz/mdCraft"

  livecheck do
    url :url
    strategy :github_latest
  end

  auto_updates true
  depends_on macos: :ventura

  app "mdCraft.app"

  zap trash: [
    "~/Library/Application Support/pl.damtox.mdcraft",
    "~/Library/Caches/pl.damtox.mdcraft",
    "~/Library/WebKit/pl.damtox.mdcraft",
  ]
end
