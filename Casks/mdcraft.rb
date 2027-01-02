cask "mdcraft" do
  version "1.4.0"
  sha256 "e6f6b4acbe63b9adf1cb896ed1a05de152e6e861fa0fa93d5826e31a0e45a6cf"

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
